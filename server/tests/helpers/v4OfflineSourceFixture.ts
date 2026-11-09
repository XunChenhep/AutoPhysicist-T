/** TEST ONLY: synthetic source packets, never durable controller acceptance or scientific evidence. */
import { buildSourcePackage } from "../../src/v4/sourcePackage.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../../src/v4/manualResearchProtocol.js";
import { currentPolicyRequest } from "./v4CurrentPolicyRequest.js";
import { researchFixtureArtifact } from "./v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest } from "../../src/v4/types.js";

export const OFFLINE_SOURCE_AUTHOR_STAGES = Object.freeze([
  "source_resolution_digest", "source_formula_ledger", "literature_survey",
]);
export const OFFLINE_SOURCE_TEXT = String.raw`\documentclass{article}
\begin{document}
Synthetic protocol fixture, not a paper. Define real input \(r\).
\[q=2r\]
No empirical evidence, calibration, execution or novelty result is supplied.
\end{document}
`;
// In-memory TeX intake uses the production byte-preserving package builder.
// No files, PDF extractor, network, controller or session storage are involved.
const sourceSeed = await buildSourcePackage({ files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex",
  contentBase64: Buffer.from(OFFLINE_SOURCE_TEXT, "utf8").toString("base64") }] });

export function offlineSourceFixtureAnswer() {
  return { summary: "Synthetic source observation only; no independent scientific validation or novelty evidence.",
    read: "all", limitations: ["Scientific applicability and independent verification remain unassessed."] };
}

export function offlineSourceFixtureRequest(stageId: string): V4ProviderRequest {
  if (!OFFLINE_SOURCE_AUTHOR_STAGES.includes(stageId)) throw new TypeError(`Unsupported synthetic Source author stage: ${stageId}`);
  const artifacts: V4Artifact[] = [{ ...researchFixtureArtifact("source_seed", structuredClone(sourceSeed), "reference_intake", "synthetic:source"), author: "user_seed" }];
  const requestFor = (stage: string): V4ProviderRequest => currentPolicyRequest({
    stageProtocolId: manualResearchProtocol.id, sessionId: "v4-offline-source-fixture", attemptId: `synthetic:${stage}`,
    stageId: stage, kind: "author", modelId: "synthetic-offline-author", inputFingerprint: "a".repeat(64),
    subject: { kind: "source_scope", artifactId: artifacts[0].id }, artifacts: structuredClone(artifacts),
    requiredArtifactKinds: [stage], repairIssues: [], signal: new AbortController().signal,
  });
  const intake = manualResearchProtocol.localIntake!(requestFor("reference_intake"));
  for (const item of intake.artifacts) artifacts.push({ ...researchFixtureArtifact(item.kind, item.content, "reference_intake"), author: "local_mechanical" });
  for (const stage of OFFLINE_SOURCE_AUTHOR_STAGES) {
    const request = requestFor(stage);
    if (stage === stageId) return request;
    request.preparedInput = manualResearchProtocol.prepare(request);
    const result = decodeManualResearchResponse(JSON.stringify(offlineSourceFixtureAnswer()), request);
    const issues = manualResearchProtocol.validate(result, request);
    if (issues.length) throw new Error(`Synthetic ${stage} upstream protocol fixture failed: ${issues.join("; ")}`);
    // Shape-compatible hypothetical upstream, NOT records admitted by a controller.
    for (const item of result.artifacts) artifacts.push({ ...researchFixtureArtifact(item.kind, item.content, stage), author: "simulated_api" });
  }
  throw new Error(`Synthetic Source request was not constructed: ${stageId}`);
}
