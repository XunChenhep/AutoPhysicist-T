import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { V4Attempt, V4ProviderRequest, V4Session } from "./types.js";
import type { RejectedResponseDiagnostic, ScientificRepairDiagnosticHistory } from "./responseRecoveryTypes.js";
import { effectiveManualProvider, fingerprintForSession, subjectForSession } from "./contract.js";
import { hasResponseRecoveryPolicy } from "./responseRecoveryPolicy.js";
import { rejectedResponseDiagnostic } from "./rejectedResponseDiagnostics.js";
import { correctionAuthoritiesSha256, correctionFeedbackSha256, correctionProviderSha256 } from "./sameStageCorrection.js";
import { protocolAdoptionCorrectionSourceMatches } from "./protocolAdoptionCorrection.js";
import type { V4PreparedInput } from "./stageProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING, DATA_DERIVATION_ASSESSMENT_POLICY } from "./dataDerivationAssessmentPolicy.js";
import { effectiveDataDerivationAssessmentPolicy } from "./dataDerivationAssessmentAdoption.js";
import { MANUAL_RESEARCH_PROTOCOL_ID } from "./manualResearchPolicy.js";
import { maintenanceStageRecoveryOriginalInput, maintenanceStageRecoverySourceMatches } from "./maintenanceStageRecovery.js";
import { readScientificRepairPromptSections, scientificRepairContextBinding } from "./losslessPromptSections.js";
import { selectResearchContext } from "./researchContext.js";
import { evidenceTextRepresentation } from "./evidenceTextRepresentation.js";
import { SCIENTIFIC_CORRECTION_BINDING, SCIENTIFIC_CORRECTION_POLICY } from "./scientificValidationDiagnostics.js";
import { scientificRepairNativeInputBinding } from "./scientificCorrectionPatch.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}` : JSON.stringify(value) ?? "null";
function fail(): never { throw new TypeError("Scientific correction diagnostic history differs from its exact rejected responses, original prompts or current frozen input binding."); }
const preparedBinding = (history: ScientificRepairDiagnosticHistory) => ({ schemaVersion: history.schemaVersion,
  sessionId: history.sessionId, attemptId: history.attemptId, historySha256: history.sha256 });
const nativePrepared = (prepared: V4PreparedInput | undefined) => prepared?.protocolId === MANUAL_RESEARCH_PROTOCOL_ID
  && prepared.responseTemplate.templateKind === DATA_DERIVATION_ASSESSMENT_POLICY.responseFormat
  && isDeepStrictEqual(prepared.responseTemplate.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
const notice = "UNACCEPTED DIAGNOSTIC HISTORY ONLY. Read these exact earlier answers and their rejection issues together with the latest raw response at latestResponseLocation. A small format patch is not the complete prior scientific argument. No patch is applied here and no response is accepted evidence. Return one complete current-stage scientific answer, honestly preserving and addressing adverse findings, uncertainty and limitations. These records confer no support, independent review, extra calls, capacity exception or changed upstream authority.";

/** A read-only suffix of the actual rejected attempts, not a replayed answer or
 * a new capacity proof. A second malformed scientific reply must not erase the
 * earlier complete argument just because a format patch intervened. */
export function scientificRepairDiagnostic(session: V4Session, attempt: V4Attempt,
  latest: RejectedResponseDiagnostic | undefined): RejectedResponseDiagnostic | undefined {
  const existingBinding = attempt.preparedInput?.responseTemplate.scientificRepairDiagnostics;
  const unavailable = () => { if (existingBinding !== undefined) fail(); return latest; };
  // An accepted correction has nothing left to protect: its history was verified before acceptance, and the session's
  // repair issues are cleared on acceptance, so recomputing the bound history here would be a false integrity failure.
  if (attempt.status === "accepted") return latest;
  if (!latest || attempt.kind !== "scientific_repair" || !hasResponseRecoveryPolicy(session) || !session.repairIssues.length) return unavailable();
  // Historical prepared prompts stay byte-for-byte frozen. New preparations
  // acquire this diagnostic only once; later validation rederives the same data.
  if (attempt.preparedInput && existingBinding === undefined) return latest;
  const position = session.attempts.findIndex(row => row.id === attempt.id);
  const previous = position < 0 ? session.attempts : session.attempts.slice(0, position);
  const source = previous.at(-1), provider = effectiveManualProvider(session);
  if (!source || source.id !== latest.attemptId || source.stageId !== attempt.stageId || source.status !== "rejected") return unavailable();
  // Only a real, explicitly bound native preparation promises to render this
  // diagnostic history. The manual protocol ID alone is not that capability:
  // historical/custom envelope protocols retain their original repair behavior.
  if (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID
    || !(DATA_DERIVATION_ASSESSMENT_POLICY.stageIds as readonly string[]).includes(attempt.stageId)
    || !isDeepStrictEqual(effectiveDataDerivationAssessmentPolicy(session, attempt), DATA_DERIVATION_ASSESSMENT_BINDING)
    || !nativePrepared(source.preparedInput)) return unavailable();
  // Only an exact, separately authorized maintenance receipt can bridge its
  // old rejected chain. No old answer becomes authority or a capacity proof.
  if (source.inputFingerprint !== attempt.inputFingerprint
    && !protocolAdoptionCorrectionSourceMatches(session, attempt, source)
    && !maintenanceStageRecoverySourceMatches(session, attempt, source)) return unavailable();
  if (!provider || attempt.stageId !== session.stageId || attempt.inputFingerprint !== fingerprintForSession(session)
    || attempt.modelId !== provider.modelId || !isDeepStrictEqual(attempt.subject, subjectForSession(session))
    || session.artifacts.some(item => item.sha256 !== sha(canonical(item.content)))) fail();

  const chain: V4Attempt[] = [];
  const nativeHistory = (SCIENTIFIC_CORRECTION_POLICY.patchStages as readonly string[]).includes(attempt.stageId)
    && (!attempt.preparedInput || isDeepStrictEqual(attempt.preparedInput.responseTemplate.scientificCorrectionPolicy, SCIENTIFIC_CORRECTION_BINDING));
  const sourceViews = new Map<string, V4Session>();
  let chainSession = session;
  let chainInputFingerprint = attempt.inputFingerprint;
  for (let index = previous.length - 1; index >= 0; index--) {
    const row = previous[index];
    if (row.stageId !== attempt.stageId || row.status !== "rejected") break;
    const next = chain[0] ?? attempt;
    const sameInput = row.inputFingerprint === chainInputFingerprint;
    const adopted = !sameInput && protocolAdoptionCorrectionSourceMatches({ ...chainSession, attempts: previous.slice(0, index + 1) }, next, row);
    const maintenance = !sameInput && maintenanceStageRecoverySourceMatches(chainSession, next, row);
    if (!sameInput && !adopted && !maintenance) break;
    if (row.modelId !== attempt.modelId || !isDeepStrictEqual(row.subject, attempt.subject)
      || !row.response?.trim() || row.responseSha256 !== sha(row.response) || !row.preparedInput
      || row.preparedInput.promptSha256 !== sha(row.preparedInput.prompt)
      || row.preparedInput.inputBytes !== Buffer.byteLength(row.preparedInput.prompt)
      || row.preparedInput.contextTokens !== provider.contextTokens || row.preparedInput.maxOutputTokens !== provider.maxOutputTokens
      || row.preparedInput.safetyTokens !== provider.safetyTokens) fail();
    if (maintenance) {
      // Each grant binds its own older authority prefix. Reconstruct that
      // exact view before crossing an earlier grant; comparing all old rows
      // against the newest session would silently truncate the original work.
      const receipt = chainSession.maintenanceStageRecoveries?.find(item => item.sourceAttemptId === row.id);
      const original = receipt && maintenanceStageRecoveryOriginalInput(chainSession, receipt);
      if (!original || fingerprintForSession(original) !== row.inputFingerprint) fail();
      chainSession = original; chainInputFingerprint = row.inputFingerprint;
    }
    sourceViews.set(row.id, chainSession);
    chain.unshift(row);
  }
  if (chain.at(-1)?.id !== source.id) fail();
  for (let index = 0; index < chain.length; index++) {
    const row = chain[index], baseline = record(row.preparedInput!.responseTemplate.correctionBaseline);
    if (row.kind !== "format_repair") continue;
    const prior = chain[index - 1];
    // A recorded native baseline names its exact original. Never silently
    // substitute another answer, an accepted artifact or a foreign stage.
    if (Object.keys(baseline).length && (!prior || baseline.sourceAttemptId !== prior.id
      || baseline.sourceResponseSha256 !== prior.responseSha256
      || !row.preparedInput!.prompt.includes(JSON.stringify(baseline)))) fail();
    if (prior && !row.preparedInput!.prompt.includes(JSON.stringify(prior.response))) fail();
  }
  if (chain.length < 2) return unavailable();
  const exactLatest = rejectedResponseDiagnostic(source, session.repairIssues);
  if (!exactLatest || !isDeepStrictEqual(exactLatest, latest)) fail();
  // Only the latest complete non-format candidate needs an authoring directory.
  // Every raw response remains unchanged below. If this candidate's old aliases
  // differ from the current directory, the protocol offers a full answer rather
  // than silently reverting to an older scientific draft.
  let candidateId: string | undefined, candidateBinding: ReturnType<typeof scientificRepairNativeInputBinding>;
  if (nativeHistory) for (let index = chain.length - 1; index >= 0; index--) {
    const row = chain[index], view = sourceViews.get(row.id)!, binding = scientificRepairNativeInputBinding(row, view.artifacts, view);
    if (binding) { candidateId = row.id; candidateBinding = binding; break; }
  }
  const previousResponses = chain.slice(0, -1).map(row => {
    const nativeInputBinding = row.id === candidateId ? candidateBinding : undefined;
    return { ...rejectedResponseDiagnostic(row)!, kind: row.kind,
      modelId: row.modelId, subject: structuredClone(row.subject), inputBytes: row.preparedInput!.inputBytes,
      ...(nativeInputBinding ? { nativeInputBinding } : {}) };
  });
  const latestNativeBinding = source.id === candidateId ? candidateBinding : undefined;
  const body: Omit<ScientificRepairDiagnosticHistory, "sha256"> = {
    schemaVersion: "v4-scientific-repair-diagnostic-history-v1", sessionId: session.id, attemptId: attempt.id,
    stageId: attempt.stageId, modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: structuredClone(attempt.subject),
    authoritySha256: correctionAuthoritiesSha256(session.artifacts), providerSha256: correctionProviderSha256(provider),
    repairIssuesSha256: correctionFeedbackSha256(session.repairIssues), latestAttemptId: source.id, latestResponseSha256: source.responseSha256!,
    latestResponseLocation: "REJECTED_RESPONSE_DIAGNOSTIC.response", previousResponses, notice,
    ...(nativeHistory ? { latestResponseNativeInput: { kind: source.kind, modelId: source.modelId, subject: structuredClone(source.subject),
      inputBytes: source.preparedInput!.inputBytes, ...(latestNativeBinding ? { nativeInputBinding: latestNativeBinding } : {}) } } : {}),
  };
  const history = { ...body, sha256: sha(JSON.stringify(body)) };
  if (existingBinding !== undefined && !isDeepStrictEqual(existingBinding, preparedBinding(history))) fail();
  return { ...latest, scientificRepairHistory: history };
}

/** Only the controller's new-prepare path adds this engine metadata. It changes
 * neither the protocol's scientific response shape nor any previous prompt. */
export function bindScientificRepairPreparedInput(request: V4ProviderRequest, prepared: V4PreparedInput): V4PreparedInput {
  const history = request.rejectedResponseDiagnostic?.scientificRepairHistory;
  if (!history) return prepared;
  if (!nativePrepared(prepared) || !isDeepStrictEqual(request.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING)) fail();
  return { ...prepared, responseTemplate: { ...prepared.responseTemplate, scientificRepairDiagnostics: preparedBinding(history) } };
}

/** Controller-level preservation check: new complete prompts must actually
 * carry the whole derived diagnostic. Counting it does not enlarge any limit. */
export function assertScientificRepairDiagnosticPrompt(request: V4ProviderRequest, prompt: string, template?: Record<string, unknown>): void {
  const diagnostic = request.rejectedResponseDiagnostic, history = diagnostic?.scientificRepairHistory;
  const encoding = template?.scientificRepairContextEncoding;
  const joint = readScientificRepairPromptSections(prompt);
  if (!history) { if (encoding !== undefined || joint) fail(); return; }
  if (joint ? encoding === undefined || request.responseCorrection || request.stageContinuation
    || !isDeepStrictEqual(encoding, scientificRepairContextBinding(joint))
    || !isDeepStrictEqual(joint.REJECTED_RESPONSE_DIAGNOSTIC, diagnostic)
    || !isDeepStrictEqual(joint.AUTHORITIES, selectResearchContext(request).artifacts.map(artifact => evidenceTextRepresentation(artifact, true, request)))
    || joint.RESPONSE_STRUCTURE !== undefined && (!template || !isDeepStrictEqual(joint.RESPONSE_STRUCTURE,
      Object.fromEntries(Object.entries(template).filter(([key]) => !["canonicalContentSchema", "scientificRepairDiagnostics", "scientificRepairContextEncoding"].includes(key)))))
    : encoding !== undefined || !prompt.includes(JSON.stringify(diagnostic))) fail();
  const { sha256, ...body } = history;
  if (request.kind !== "scientific_repair" || !request.manualProvider || sha256 !== sha(JSON.stringify(body))
    || template !== undefined && !isDeepStrictEqual(template.scientificRepairDiagnostics, preparedBinding(history))
    || history.sessionId !== request.sessionId || history.attemptId !== request.attemptId || history.stageId !== request.stageId
    || history.modelId !== request.modelId || history.inputFingerprint !== request.inputFingerprint
    || !isDeepStrictEqual(history.subject, request.subject)
    || history.authoritySha256 !== correctionAuthoritiesSha256(request.artifacts)
    || history.providerSha256 !== correctionProviderSha256(request.manualProvider)
    || history.repairIssuesSha256 !== correctionFeedbackSha256(request.repairIssues)
    || history.latestAttemptId !== diagnostic.attemptId || history.latestResponseSha256 !== diagnostic.responseSha256
    || diagnostic.responseSha256 !== sha(diagnostic.response) || diagnostic.responseBytes !== Buffer.byteLength(diagnostic.response)
    || !history.previousResponses.length || new Set([...history.previousResponses.map(row => row.attemptId), diagnostic.attemptId]).size !== history.previousResponses.length + 1
    || history.previousResponses.some(row => row.stageId !== request.stageId || row.modelId !== request.modelId
      || !isDeepStrictEqual(row.subject, request.subject) || row.responseSha256 !== sha(row.response)
      || row.responseBytes !== Buffer.byteLength(row.response) || row.scientificAcceptance !== false || row.status !== "rejected_unvalidated")
    ) fail();
}
