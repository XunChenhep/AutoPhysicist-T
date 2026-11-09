import { V4ProviderError } from "./controller.js";
import type { V4Provider, V4ProviderRequest, V4StageResult } from "./types.js";

export const V4_MOCK_SCENARIOS = [
  "success", "no_calculation", "missing_evidence", "invalid_premise", "format_once",
  "format_failure", "network_failure", "permanent_failure", "repair_once", "repair_exhausted",
] as const;
export type V4MockScenario = typeof V4_MOCK_SCENARIOS[number];

export function mockStageSuccess(request: V4ProviderRequest): V4StageResult {
  const inputIds = request.artifacts.map(item => item.id);
  return {
    schemaVersion: "autophysicist-v4-stage-result-v1", stageId: request.stageId,
    disposition: request.stageId === "final_report" ? "finish_manuscript_candidate" : "advance",
    subject: request.subject, inputFingerprint: request.inputFingerprint,
    artifacts: request.requiredArtifactKinds.map(kind => {
      let content: Record<string, unknown> = { simulation: true, note: "Synthetic control fixture, not scientific evidence." };
      if (kind === "idea_board") content = { candidates: Array.from({ length: 5 }, (_, index) => ({ id: `I${index + 1}`, title: `Synthetic control candidate ${index + 1}` })) };
      if (kind === "idea_selection") {
        const board = request.artifacts.find(item => item.kind === "idea_board");
        content = { boardArtifactId: board?.id, selectedCandidateIds: ["I1", "I2"] };
      }
      if (kind === "research_contract_bundle") content = {
        target: { question: "Synthetic control target; not an actual research question." },
        targetNovelty: { note: "Simulated novelty check. No literature retrieval occurred." },
        claimEvidenceContract: { note: "Simulated claim binding. No journal-level assessment occurred." },
      };
      return { kind, content };
    }),
    decision: {
      summary: "Simulated stage disposition for control-path verification only.", evidenceIds: inputIds, readArtifactIds: inputIds,
      unresolvedIssues: [], blockingIssues: [], reviewStatus: "complete", remainingClaims: "supported", remainingContribution: "supported",
    },
  };
}

/** Entirely deterministic and offline. No provider registry, credentials, fetch, Python or legacy orchestrator. */
export class V4MockProvider implements V4Provider {
  readonly mode = "simulation" as const;
  readonly calls: Array<{ sessionId: string; attemptId: string; stageId: string; kind: string; modelId: string }> = [];

  constructor(private readonly scenarioOverride?: V4MockScenario) {}

  async complete(request: V4ProviderRequest): Promise<string> {
    if (request.signal.aborted) throw new V4ProviderError("Mock request was aborted before dispatch.", false);
    this.calls.push({ sessionId: request.sessionId, attemptId: request.attemptId, stageId: request.stageId, kind: request.kind, modelId: request.modelId });
    const scenario = this.scenarioOverride ?? request.artifacts.find(item => item.author === "user_seed")?.content.scenario ?? "success";
    if (!V4_MOCK_SCENARIOS.includes(scenario as V4MockScenario)) throw new V4ProviderError("Unknown simulation scenario.", false);
    const result = mockStageSuccess(request);
    if (request.stageId === "source_formula_ledger") {
      if (scenario === "format_failure" || (scenario === "format_once" && request.kind === "author")) return "{incomplete synthetic JSON";
      if (scenario === "network_failure") throw new V4ProviderError("Simulated transient service failure; no network request occurred.");
      if (scenario === "permanent_failure") throw new V4ProviderError("Simulated permanent capability failure; no network request occurred.", false);
    }
    if (request.stageId === "data_need_check" && scenario === "missing_evidence") {
      result.disposition = "close_evidence_insufficient";
      result.artifacts = [];
      result.decision.remainingClaims = "insufficient";
      result.decision.remainingContribution = "unassessed";
      result.decision.blockingIssues = ["Synthetic required evidence is unavailable."];
      result.decision.unresolvedIssues = [...result.decision.blockingIssues];
      result.decision.summary = "SIMULATION: close with missing evidence; this is not a scientific negative result.";
    }
    if (request.stageId === "calculation_need_check" && scenario === "invalid_premise") {
      result.disposition = "close_invalid_premise";
      result.artifacts = [];
      result.decision.remainingClaims = "insufficient";
      result.decision.remainingContribution = "insufficient";
      result.decision.blockingIssues = ["Synthetic premise-failure fixture, not a finding about any physical model."];
      result.decision.summary = "SIMULATION: stop dependent work after a bounded premise-failure verdict.";
    }
    if (request.stageId === "calculation_need_check" && scenario === "no_calculation") {
      result.disposition = "no_calculation_required";
      result.decision.summary = "SIMULATION: the declared fixture does not require numerical computation.";
    }
    if (request.stageId === "derivation_execution" && (scenario === "repair_exhausted" || (scenario === "repair_once" && request.kind === "author"))) {
      result.disposition = "retry_current";
      result.artifacts = [];
      result.onExhaustion = "evidence_insufficient";
      result.decision.remainingClaims = "insufficient";
      result.decision.remainingContribution = "unassessed";
      result.decision.blockingIssues = ["Synthetic defect in the current unaccepted artifact."];
      result.decision.summary = "SIMULATION: repair only the current artifact once; if exhausted, close without a negative scientific claim.";
    }
    return JSON.stringify(result);
  }
}
