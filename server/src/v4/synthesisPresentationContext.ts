import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { hasForwardRuntimePolicy } from "./forwardRuntimePolicy.js";
import type { V4Artifact, V4Session } from "./types.js";

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const HASH = /^[a-f0-9]{64}$/;
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (record(value)) return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export const synthesisPresentationContentHash = (value: unknown) => sha(canonical(value));
const ids = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string" && item.trim())
  && new Set(value).size === value.length;

export interface SynthesisPresentationContext {
  schemaVersion: "v4-synthesis-adverse-reader-context-v1";
  sessionId: string;
  stageId: "evidence_synthesis";
  artifactId: "evidence_synthesis:evidence_synthesis";
  authoritySha256: string;
  bindingSha256: string;
  attemptId: string;
  preparedInputSha256: string;
  rawResponse: string;
  rawResponseSha256: string;
  /** Complete mechanical downgrade fields except the separately retained raw response. */
  diagnosticMetadata: Row;
  adverseDecision: {
    stageStatus: "failed";
    kind: "evidence_insufficient";
    disposition: "close_evidence_insufficient";
    decisionAttemptId: string;
    diagnosticArtifactId: string;
    diagnosticSha256: string;
    scientificAcceptance: false;
    reason: string;
  };
  warning: string;
}

/** Exact JSON or its exact fenced carrier only. Never repair scientific text. */
export function synthesisPresentationAuthorResponse(context: Pick<SynthesisPresentationContext, "rawResponse">): Row | undefined {
  try {
    const raw = context.rawResponse.trim(), fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(raw);
    const parsed: unknown = JSON.parse(fence ? fence[1] : raw);
    return record(parsed) ? parsed : undefined;
  } catch { return; }
}

function responseMatchesArtifact(value: unknown, response: Row | undefined): boolean {
  if (!record(value) || !response || response.schemaVersion !== "autophysicist-v4-stage-result-v1"
    || response.stageId !== "evidence_synthesis" || response.disposition !== "close_evidence_insufficient"
    || !Array.isArray(response.artifacts) || response.artifacts.length !== 1 || !record(response.artifacts[0])
    || Object.keys(response.artifacts[0]).some(key => !["kind", "content"].includes(key))
    || response.artifacts[0].kind !== "evidence_synthesis" || !isDeepStrictEqual(response.artifacts[0].content, value)
    || !record(response.decision) || response.decision.reviewStatus !== "complete"
    || typeof response.decision.summary !== "string" || !response.decision.summary.trim()
    || !ids(response.decision.readArtifactIds) || !ids(response.decision.evidenceIds) || !response.decision.evidenceIds.length) return false;
  const readIds = response.decision.readArtifactIds;
  return response.decision.evidenceIds.every(id => readIds.includes(id));
}

function diagnosticContent(context: SynthesisPresentationContext): Row {
  return { ...context.diagnosticMetadata, authoredResponse: context.rawResponse };
}

/** Validate the frozen display snapshot, including the original envelope and
 * diagnostic hash. The service additionally compares it to the live immutable
 * attempt binding on every read; this is not a scientific reassessment. */
export function synthesisReaderContextMatchesArtifact(value: unknown, context: SynthesisPresentationContext): boolean {
  const adverse = context?.adverseDecision;
  return context?.schemaVersion === "v4-synthesis-adverse-reader-context-v1" && typeof context.sessionId === "string" && !!context.sessionId
    && context.stageId === "evidence_synthesis" && context.artifactId === "evidence_synthesis:evidence_synthesis"
    && typeof context.attemptId === "string" && !!context.attemptId && HASH.test(context.preparedInputSha256)
    && HASH.test(context.authoritySha256) && synthesisPresentationContentHash(value) === context.authoritySha256
    && typeof context.rawResponse === "string" && sha(context.rawResponse) === context.rawResponseSha256
    && adverse?.stageStatus === "failed" && adverse.kind === "evidence_insufficient" && adverse.disposition === "close_evidence_insufficient"
    && adverse.decisionAttemptId === context.attemptId && adverse.scientificAcceptance === false
    && /^evidence_synthesis:workflow_downgrade:[1-9]\d*$/.test(adverse.diagnosticArtifactId)
    && typeof adverse.reason === "string" && !!adverse.reason.trim() && typeof context.warning === "string"
    && record(context.diagnosticMetadata) && !Object.hasOwn(context.diagnosticMetadata, "authoredResponse")
    && context.diagnosticMetadata.schemaVersion === "v4-forward-downgrade-record-v1" && context.diagnosticMetadata.stageId === context.stageId
    && context.diagnosticMetadata.kind === adverse.kind && context.diagnosticMetadata.reason === adverse.reason
    && context.diagnosticMetadata.decisionAttemptId === context.attemptId && context.diagnosticMetadata.responseSha256 === context.rawResponseSha256
    && context.diagnosticMetadata.scientificAcceptance === false
    && synthesisPresentationContentHash(diagnosticContent(context)) === adverse.diagnosticSha256
    && synthesisPresentationContentHash({ ...context, bindingSha256: "" }) === context.bindingSha256
    && responseMatchesArtifact(value, synthesisPresentationAuthorResponse(context));
}

/** Deliberately narrow: one locally recorded failed Evidence Synthesis and one
 * accepted author response with a matching scientific nonacceptance record.
 * Other failed stages, failed transports and unaccepted responses are excluded. */
export function synthesisPresentationContext(session: V4Session, artifact: V4Artifact): SynthesisPresentationContext | undefined {
  if (artifact.stageId !== "evidence_synthesis" || session.stages.evidence_synthesis?.status !== "failed") return;
  const stage = session.stages.evidence_synthesis;
  const same = session.artifacts.filter(item => item.id === artifact.id);
  if (!hasForwardRuntimePolicy(session) || artifact.id !== "evidence_synthesis:evidence_synthesis" || artifact.kind !== "evidence_synthesis"
    || !["externally_supplied", "simulated_api"].includes(artifact.author) || same.length !== 1 || !isDeepStrictEqual(same[0], artifact)
    || session.forkedFrom?.inheritedArtifacts.some(item => item.id === artifact.id)
    || !isDeepStrictEqual(stage.acceptedArtifactIds, [artifact.id]) || artifact.sha256 !== synthesisPresentationContentHash(artifact.content))
    throw new Error("Synthesis presentation requires its exact unique recorded scientific artifact and forward policy.");
  const issues = session.forwardCompletion?.issues ?? [], matches = issues.filter(item => item.stageId === artifact.stageId);
  const issue = matches[0];
  if (matches.length !== 1 || issue.kind !== "evidence_insufficient" || !issue.decisionAttemptId || issue.reason !== stage.reason)
    throw new Error("Synthesis presentation failed stage lacks its unique evidence-insufficient decision.");
  const attempts = session.attempts.filter(item => item.id === issue.decisionAttemptId);
  const attempt = attempts[0], input = attempt?.preparedInput, template = input?.responseTemplate;
  if (attempts.length !== 1 || attempt.stageId !== artifact.stageId || attempt.status !== "accepted"
    || !["author", "scientific_repair", "format_repair", "transport_retry", "artifact_access", "continuation"].includes(attempt.kind)
    || typeof attempt.response !== "string" || sha(attempt.response) !== attempt.responseSha256
    || !input || input.protocolId !== session.stageProtocolId || input.protocolId !== "manual-research-v1"
    || sha(input.prompt) !== input.promptSha256 || template?.templateKind !== "descriptive_schema_not_a_scientific_answer"
    || !record(template.envelope) || template.envelope.stageId !== artifact.stageId
    || template.envelope.schemaVersion !== "autophysicist-v4-stage-result-v1" || !ids(input.readArtifactIds))
    throw new Error("Synthesis presentation accepted author attempt or frozen input binding mismatch.");
  const response = synthesisPresentationAuthorResponse({ rawResponse: attempt.response });
  if (!responseMatchesArtifact(artifact.content, response)) throw new Error("Synthesis presentation original response or artifact content mismatch.");
  const readIds = (response!.decision as Row).readArtifactIds as string[];
  if (readIds.some(id => !input.readArtifactIds.includes(id) || id === artifact.id
    || session.artifacts.filter(item => item.id === id).length !== 1
    || session.artifacts.some(item => item.id === id && synthesisPresentationContentHash(item.content) !== item.sha256)))
    throw new Error("Synthesis presentation author-declared reading is not bound to supplied recorded inputs.");
  const diagnostics = session.artifacts.filter(item => item.stageId === artifact.stageId && item.kind === "workflow_downgrade");
  const diagnostic = diagnostics[0];
  if (diagnostics.length !== 1 || diagnostic.id !== `${artifact.stageId}:workflow_downgrade:${issues.indexOf(issue) + 1}`
    || session.artifacts.filter(item => item.id === diagnostic.id).length !== 1 || diagnostic.author !== "local_mechanical"
    || diagnostic.sha256 !== synthesisPresentationContentHash(diagnostic.content))
    throw new Error("Synthesis presentation downgrade artifact identity or hash mismatch.");
  const output: SynthesisPresentationContext = { schemaVersion: "v4-synthesis-adverse-reader-context-v1", sessionId: session.id,
    stageId: "evidence_synthesis", artifactId: "evidence_synthesis:evidence_synthesis", authoritySha256: artifact.sha256,
    bindingSha256: "", attemptId: attempt.id, preparedInputSha256: synthesisPresentationContentHash(input),
    rawResponse: attempt.response, rawResponseSha256: attempt.responseSha256,
    diagnosticMetadata: structuredClone(Object.fromEntries(Object.entries(diagnostic.content).filter(([key]) => key !== "authoredResponse"))),
    adverseDecision: { stageStatus: "failed", kind: "evidence_insufficient", disposition: "close_evidence_insufficient", decisionAttemptId: attempt.id,
      diagnosticArtifactId: diagnostic.id, diagnosticSha256: diagnostic.sha256, scientificAcceptance: false, reason: issue.reason },
    warning: "Evidence insufficient. This stage remains failed and is not scientifically accepted. The original author response was recorded unchanged; a readable PDF does not establish a stage pass, scientific validation or publication readiness. Author-declared reading is not independent proof of reading the underlying primary sources." };
  output.bindingSha256 = synthesisPresentationContentHash({ ...output, bindingSha256: "" });
  if (!isDeepStrictEqual(diagnostic.content, diagnosticContent(output)) || !synthesisReaderContextMatchesArtifact(artifact.content, output))
    throw new Error("Synthesis presentation lacks the exact original response and scientific nonacceptance downgrade binding.");
  return output;
}
