import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { assessmentObject as object, assessmentText as text, assessmentError as fail, parseCompactAssessment } from "./compactAssessmentJson.js";
import { hasDataDerivationAssessmentPolicy } from "./dataDerivationAssessmentPolicy.js";
import { derivationWindowPhase } from "./derivationAcceptanceWindow.js";
import type { V4ProviderRequest, V4Artifact, V4Attempt } from "./types.js";
import { RESEARCH_SCIENTIFIC_SCHEMA_VERSION, type ResearchValueSchema } from "./scientificSchemas.js";
import { assertScientificRepairDiagnosticPrompt } from "./scientificRepairDiagnostics.js";
import { SCIENTIFIC_CORRECTION_POLICY, SCIENTIFIC_CORRECTION_BINDING, hasPreparedScientificCorrection } from "./scientificValidationDiagnostics.js";
import type { NativeScientificCorrectionBaseline, RejectedResponseDiagnostic, ScientificRepairNativeInputBinding } from "./responseRecoveryTypes.js";
import { readScientificRepairPromptSections, scientificRepairContextBinding } from "./losslessPromptSections.js";
import { correctionAuthoritiesSha256 } from "./sameStageCorrection.js";
import { evidenceTextRepresentation } from "./evidenceTextRepresentation.js";
import { decodeLosslessContext } from "./losslessContextEncoding.js";
export { SCIENTIFIC_CORRECTION_POLICY, SCIENTIFIC_CORRECTION_BINDING } from "./scientificValidationDiagnostics.js";
export const SCIENTIFIC_CORRECTION_PROMPT_GUIDANCE = "v4-scientific-correction-current-wire-v1";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const nativeTemplateKind = "data_derivation_assessment_slots_v1";
const forbiddenKeys = new Set(["__proto__", "prototype", "constructor"]);
const envelopeKeys = new Set(["schemaVersion", "artifacts", "decision", "subject", "inputFingerprint", "stageId", "search", "acquire", "patch",
  "scientificPatch", "scientificCorrection", "scientificCorrectionPolicy", "dataDerivationAssessment"]);
const declarations = new Set(["action", "read", "reason", "scientificReviewComplete", "reviewComplete", "boundaryComplete", "onExhaustion"]);

export function hasPreparedScientificCorrectionPolicy(request: V4ProviderRequest): boolean {
  return hasPreparedScientificCorrection(request);
}
export function canPrepareScientificCorrectionPolicy(request: V4ProviderRequest): boolean {
  return request.preparedInput ? hasPreparedScientificCorrectionPolicy(request)
    : hasDataDerivationAssessmentPolicy(request) && (SCIENTIFIC_CORRECTION_POLICY.validationStages as readonly string[]).includes(request.stageId);
}

/** Mechanical merge only: object fields or existing array indices; no ID matching,
 * inferred scientific values, deletion sentinel, sparse append, or prototype keys. */
export function mergeScientificCorrection(old: unknown, patch: unknown): unknown {
  const check = (value: unknown) => {
    const stack = [{ value, depth: 0 }];
    while (stack.length) {
      const item = stack.pop()!;
      if (item.depth > 60 || typeof item.value === "number" && !Number.isFinite(item.value)) fail("Scientific patch contains excessive nesting or a non-finite number.");
      if (item.value && typeof item.value === "object") for (const [key, child] of Object.entries(item.value)) {
        if (forbiddenKeys.has(key)) fail("Scientific patch cannot contain prototype-changing keys.");
        stack.push({ value: child, depth: item.depth + 1 });
      }
    }
  };
  check(old); check(patch);
  const merge = (before: unknown, change: unknown, path: string, depth: number): unknown => {
    if (depth > 60) fail("Scientific patch contains excessive nesting.");
    if (Array.isArray(before) && object(change)) {
      const result = structuredClone(before);
      for (const [key, value] of Object.entries(change)) {
        const index = Number(key);
        if (!/^(0|[1-9]\d*)$/.test(key) || !Number.isSafeInteger(index) || index >= before.length)
          fail(`Scientific array patch ${path} requires existing exact zero-based indices; replace the whole array explicitly to change its length.`);
        result[index] = merge(before[index], value, `${path}[${index}]`, depth + 1);
      }
      return result;
    }
    if (object(before) && object(change)) return Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(change)])].map(key =>
      [key, Object.hasOwn(change, key) ? merge(before[key], change[key], path ? `${path}.${key}` : key, depth + 1) : structuredClone(before[key])]));
    return structuredClone(change);
  };
  return merge(old, patch, "", 0);
}

export interface ScientificCorrectionBinding {
  schemaVersion: "v4-scientific-correction-baseline-v1";
  policy: { version: string; sha256: string };
  sessionId: string; attemptId: string; stageId: string; modelId: string;
  subject: { kind: string; artifactId: string }; inputFingerprint: string;
  historySha256: string; authoritySha256: string; currentSchemaSha256: string; directorySha256: string;
  baselineAttemptId: string; baselineResponseSha256: string; baselineBodySha256: string;
  baselineInputFingerprint: string; baselinePromptSha256: string; baselineSchemaSha256: string; baselineLocation: string;
}
export interface ScientificCorrectionBaseline { binding: ScientificCorrectionBinding; body: Record<string, unknown> }
function completeNativeBody(body: Record<string, unknown>): boolean {
  return !Object.keys(body).some(key => envelopeKeys.has(key) && !(key === "schemaVersion" && body.schemaVersion === RESEARCH_SCIENTIFIC_SCHEMA_VERSION))
    && text(body.action) && text(body.reason) && body.read === "all" && object(body.analysis)
    && body.analysis.serializationStatus === "complete" && text(body.analysis.derivation)
    && Array.isArray(body.stepResults) && body.stepResults.length > 0 && text(body.summary);
}

/** Additional artifacts may be appended, but no old alias may acquire a new
 * meaning. All scientific/data identity directory rows remain exact. */
function compatibleDirectory(old: Record<string, unknown>, current: Record<string, unknown>): boolean {
  if (!Array.isArray(old.artifacts) || !Array.isArray(current.artifacts)
    || !isDeepStrictEqual(old.scientific, current.scientific) || !isDeepStrictEqual(old.data, current.data)) return false;
  return old.artifacts.every(row => object(row) && current.artifacts instanceof Array
    && current.artifacts.filter(next => object(next) && next.ref === row.ref).length === 1
    && current.artifacts.some(next => isDeepStrictEqual(next, row)));
}

/** Derived only from controller-verified rejected history. A newest format answer
 * is never a scientific baseline, even when it happens to be a full JSON object. */
export function scientificCorrectionBaseline(request: V4ProviderRequest, schema: ResearchValueSchema, directory: Record<string, unknown>): ScientificCorrectionBaseline | null {
  if (!canPrepareScientificCorrectionPolicy(request) || request.kind !== "scientific_repair"
    || !(SCIENTIFIC_CORRECTION_POLICY.patchStages as readonly string[]).includes(request.stageId)
    || derivationWindowPhase(request) !== null || request.responseCorrection) return null;
  const diagnostic = request.rejectedResponseDiagnostic, history = diagnostic?.scientificRepairHistory;
  if (!history) return null;
  assertScientificRepairDiagnosticPrompt(request, JSON.stringify(diagnostic));
  const candidates = [...history.previousResponses, ...(history.latestResponseNativeInput ? [{ ...diagnostic!, ...history.latestResponseNativeInput }] : [])];
  for (let index = candidates.length - 1; index >= 0; index--) {
    const source = candidates[index];
    if (!["author", "scientific_repair"].includes(source.kind)) continue;
    let body: Record<string, unknown>;
    try { body = parseCompactAssessment(source.response); } catch { continue; }
    const native = source.nativeInputBinding;
    if (Object.hasOwn(body, "scientificPatch")) {
      const rebuilt = native?.reconstructedScientificBaseline;
      if (!rebuilt || rebuilt.sourceAttemptId !== source.attemptId || rebuilt.sourceResponseSha256 !== source.responseSha256
        || rebuilt.sourcePreparedPromptSha256 !== source.promptSha256 || rebuilt.bodySha256 !== sha(JSON.stringify(rebuilt.body))) continue;
      body = structuredClone(rebuilt.body);
    }
    // Parseable whole native work, not a tool response, format patch, envelope,
    // or an already incremental scientific patch whose chain would need replay.
    if (!completeNativeBody(body)) continue;
    if (!native || native.templateKind !== nativeTemplateKind || native.directorySha256 !== sha(JSON.stringify(native.directory))
      || !compatibleDirectory(native.directory, directory)
      || !/^[a-f0-9]{64}$/.test(native.canonicalContentSchemaSha256) || !source.promptSha256) continue;
    // Missing optional empty slots remain missing until the existing decoder's
    // normal container normalization. No local scientific completion happens here.
    try { mergeScientificCorrection(body, {}); } catch { continue; }
    const binding: ScientificCorrectionBinding = { schemaVersion: "v4-scientific-correction-baseline-v1", policy: SCIENTIFIC_CORRECTION_BINDING,
      sessionId: request.sessionId, attemptId: request.attemptId, stageId: request.stageId, modelId: request.modelId,
      subject: structuredClone(request.subject), inputFingerprint: request.inputFingerprint,
      historySha256: history.sha256, authoritySha256: history.authoritySha256, currentSchemaSha256: sha(JSON.stringify(schema)), directorySha256: sha(JSON.stringify(directory)),
      baselineAttemptId: source.attemptId, baselineResponseSha256: source.responseSha256, baselineBodySha256: sha(JSON.stringify(body)),
      baselineInputFingerprint: source.inputFingerprint, baselinePromptSha256: source.promptSha256,
      baselineSchemaSha256: native.canonicalContentSchemaSha256,
      baselineLocation: index === history.previousResponses.length ? "REJECTED_RESPONSE_DIAGNOSTIC.response"
        : `REJECTED_RESPONSE_DIAGNOSTIC.scientificRepairHistory.previousResponses[${index}].response` };
    return { binding, body };
  }
  return null;
}

export function preparedScientificCorrection(request: V4ProviderRequest, schema: ResearchValueSchema, directory: Record<string, unknown>): ScientificCorrectionBaseline | null {
  const marker = request.preparedInput?.responseTemplate.scientificCorrection;
  if (marker === undefined) return null;
  const baseline = scientificCorrectionBaseline(request, schema, directory);
  if (!baseline || !isDeepStrictEqual(marker, baseline.binding)) fail("Scientific patch lost its exact prepared policy, baseline, history, schema, current authority or request identity.");
  return baseline;
}

/** Presentation-only override for newly prepared, actually bound patch forms.
 * Historical prepared requests without this separate marker retain their exact
 * old header and diagnostic notice, even when they already supported a patch. */
export function currentScientificCorrectionHeader(request: V4ProviderRequest, currentTemplate?: Record<string, unknown>): string | null {
  const template = request.preparedInput?.responseTemplate ?? currentTemplate;
  if (template?.scientificCorrectionPromptGuidance !== SCIENTIFIC_CORRECTION_PROMPT_GUIDANCE) return null;
  if (template.templateKind !== nativeTemplateKind || !isDeepStrictEqual(template.scientificCorrectionPolicy, SCIENTIFIC_CORRECTION_BINDING)
    || !object(template.canonicalContentSchema) || !object(template.directory))
    fail("Current scientific-patch guidance requires its actual complete native template.");
  const baseline = scientificCorrectionBaseline(request, template.canonicalContentSchema as unknown as ResearchValueSchema, template.directory);
  if (!baseline || !isDeepStrictEqual(template.scientificCorrection, baseline.binding))
    fail("Current scientific-patch guidance requires its exact available scientific baseline.");
  return "CORRECTION ROUND: prefer the bound scientificPatch in the CURRENT RESPONSE_STRUCTURE.wireShape. This is scientific_repair, NOT format repair: do not use {patch:{...}}. Explicitly provide current action, read:'all', reason and scientificReviewComplete:true beside scientificPatch; a truthful nonempty array of the supplied identities you actually read in full is accepted wherever read:'all' is, and what it leaves out is recorded unread rather than refused. Change only the scientific slots you actually reassess; every omitted scientific value is copied exactly from the displayed bound unaccepted baseline, not from a failed format rewrite. Read and reassess the complete reconstructed argument, adverse findings and current evidence; a patch does not certify success. A complete native answer with current action/read/reason remains a legitimate alternative.\n\nCURRENT WIRE NOTICE: earlier rejected answers and scientificRepairHistory.notice are immutable diagnostic history. Their historical complete-answer wording does not require recopying unchanged science or override this currently bound scientificPatch form. The complete reconstructed result, not merely the changed rows, still undergoes every existing scientific check. No reading/review declaration is inherited, no accepted authority changes, and no extra call or capacity credit is granted.";
}

/** Source request reconstruction has no provider/store operations and never
 * copies an earlier prompt into a new request. The caller supplies the exact
 * source authority view, including across a verified maintenance boundary. */
export function rejectedScientificPatchBaseline(source: V4Attempt, artifacts: V4Artifact[],
  economy: { contextEconomyPolicy?: { version: string; sha256: string } } = {}): NativeScientificCorrectionBaseline | undefined {
  let parsed: Record<string, unknown>;
  try { parsed = parseCompactAssessment(source.response ?? ""); } catch { return undefined; }
  if (!Object.hasOwn(parsed, "scientificPatch")) return undefined;
  const prepared = source.preparedInput, marker = prepared?.responseTemplate.scientificCorrection;
  if (!prepared || source.status !== "rejected" || source.responseSha256 !== sha(source.response!) || prepared.promptSha256 !== sha(prepared.prompt)
    || prepared.inputBytes !== Buffer.byteLength(prepared.prompt)) fail("Rejected scientific patch lost its exact source preparation or raw response.");
  if (source.kind !== "scientific_repair" || marker === undefined) return undefined;
  if (!object(marker)) fail("Rejected scientific patch has a malformed previously bound baseline marker.");
  const joint = readScientificRepairPromptSections(prepared.prompt);
  const lines = prepared.prompt.split("\n"), diagnosticLines = lines.filter(line => line.startsWith("REJECTED_RESPONSE_DIAGNOSTIC "));
  if (joint ? diagnosticLines.length !== 0 : diagnosticLines.length !== 1) fail("Rejected scientific patch has ambiguous complete diagnostic history.");
  const diagnostic = (joint?.REJECTED_RESPONSE_DIAGNOSTIC ?? JSON.parse(diagnosticLines[0].slice("REJECTED_RESPONSE_DIAGNOSTIC ".length))) as RejectedResponseDiagnostic;
  const feedback = lines.filter(line => line.startsWith("CORRECTION_ISSUES "));
  if (feedback.length !== 1 || !diagnostic.scientificRepairHistory
    || diagnostic.scientificRepairHistory.authoritySha256 !== correctionAuthoritiesSha256(artifacts))
    fail("Rejected scientific patch cannot borrow another authority view or omit its original feedback.");
  const template = prepared.responseTemplate;
  const request = { stageProtocolId: prepared.protocolId, sessionId: diagnostic.scientificRepairHistory.sessionId,
    attemptId: source.id, stageId: source.stageId, kind: source.kind, modelId: source.modelId, subject: source.subject,
    inputFingerprint: source.inputFingerprint, artifacts, repairIssues: JSON.parse(feedback[0].slice("CORRECTION_ISSUES ".length)),
    dataDerivationAssessmentPolicy: template.dataDerivationAssessmentPolicy,
    responseRecoveryPolicy: template.responseRecoveryPolicy,
    // The saved authority view is a function of the session's creation binding, never of the running build.
    ...(economy.contextEconomyPolicy ? { contextEconomyPolicy: { ...economy.contextEconomyPolicy } } : {}),
    manualProvider: { modelId: source.modelId, contextTokens: prepared.contextTokens, maxOutputTokens: prepared.maxOutputTokens, safetyTokens: prepared.safetyTokens },
    rejectedResponseDiagnostic: diagnostic, preparedInput: prepared } as V4ProviderRequest;
  // Recheck the saved request's actual read set, not today's optional archive
  // selection. No new historical reading claim or reconstructed context is made.
  const authorityLines = lines.filter(line => line.startsWith("AUTHORITIES "));
  const authorities = joint?.AUTHORITIES ?? (authorityLines.length === 1 ? decodeLosslessContext(JSON.parse(authorityLines[0].slice("AUTHORITIES ".length))) : null);
  if (!isDeepStrictEqual(authorities, artifacts.filter(artifact => prepared.readArtifactIds.includes(artifact.id)).map(artifact => evidenceTextRepresentation(artifact, true, request)))
    || joint && !isDeepStrictEqual(template.scientificRepairContextEncoding, scientificRepairContextBinding(joint))
    || joint?.RESPONSE_STRUCTURE && !isDeepStrictEqual(joint.RESPONSE_STRUCTURE, Object.fromEntries(Object.entries(template)
      .filter(([key]) => !["canonicalContentSchema", "scientificRepairDiagnostics", "scientificRepairContextEncoding"].includes(key)))))
    fail("Rejected scientific patch lost its exact complete saved authority/template representation.");
  const diagnosticTemplate = { ...template }; delete diagnosticTemplate.scientificRepairContextEncoding;
  assertScientificRepairDiagnosticPrompt(request, JSON.stringify(diagnostic), diagnosticTemplate);
  const baseline = preparedScientificCorrection(request, template.canonicalContentSchema as unknown as ResearchValueSchema, template.directory as Record<string, unknown>);
  if (!baseline) fail("Rejected scientific patch has no reconstructable exact baseline.");
  let body: Record<string, unknown>;
  try { body = reconstructScientificCorrection(parsed, baseline).body; }
  catch { return undefined; } // An invalid authored patch remains diagnostic, not corrupt stored preparation.
  return { schemaVersion: "v4-rejected-scientific-patch-baseline-v1", sourceAttemptId: source.id,
    sourceResponseSha256: source.responseSha256!, sourcePreparedPromptSha256: prepared.promptSha256,
    scientificCorrectionSha256: sha(JSON.stringify(marker)), bodySha256: sha(JSON.stringify(body)), body };
}

export function scientificRepairNativeInputBinding(source: V4Attempt, artifacts: V4Artifact[],
  economy: { contextEconomyPolicy?: { version: string; sha256: string } } = {}): ScientificRepairNativeInputBinding | undefined {
  const template = source.preparedInput?.responseTemplate;
  if (!["author", "scientific_repair"].includes(source.kind) || template?.templateKind !== nativeTemplateKind
    || !object(template.directory) || !object(template.canonicalContentSchema)
    || template.directorySha256 !== sha(JSON.stringify(template.directory))) return undefined;
  const joint = readScientificRepairPromptSections(source.preparedInput!.prompt);
  const lines = source.preparedInput!.prompt.split("\n").filter(line => line.startsWith("RESPONSE_STRUCTURE "));
  const printed = joint?.RESPONSE_STRUCTURE ?? (lines.length === 1 ? JSON.parse(lines[0].slice("RESPONSE_STRUCTURE ".length)) : null);
  if (!object(printed) || printed.templateKind !== template.templateKind || !isDeepStrictEqual(printed.directory, template.directory)
    || printed.directorySha256 !== template.directorySha256)
    fail("Scientific baseline directory differs from the exact source's saved prompt; old aliases cannot be reinterpreted.");
  const reconstructed = rejectedScientificPatchBaseline(source, artifacts, economy);
  let body: Record<string, unknown>;
  try { body = reconstructed?.body ?? parseCompactAssessment(source.response ?? ""); } catch { return undefined; }
  if (!completeNativeBody(body)) return undefined;
  return { templateKind: nativeTemplateKind, canonicalContentSchemaSha256: sha(JSON.stringify(template.canonicalContentSchema)),
    directorySha256: template.directorySha256 as string, directory: structuredClone(template.directory),
    ...(reconstructed ? { reconstructedScientificBaseline: reconstructed } : {}) };
}

/** Current reading/routing/review declarations are never inherited. Omitted
 * scientific slots retain exact original values; explicit changes are authored. */
export function reconstructScientificCorrection(parsed: Record<string, unknown>, baseline: ScientificCorrectionBaseline) {
  if (!object(parsed.scientificPatch) || Object.keys(parsed).some(key => !["action", "read", "reason", "scientificReviewComplete", "boundaryComplete", "onExhaustion", "scientificPatch"].includes(key))
    || parsed.read !== "all" && !(Array.isArray(parsed.read) && parsed.read.length > 0 && parsed.read.every(text)) || !text(parsed.action) || !text(parsed.reason) || parsed.scientificReviewComplete !== true)
    fail("Scientific patch requires explicit current action, read:'all' or the exact nonempty array of the supplied identities you actually read in full, reason and scientificReviewComplete:true, separate from its scientificPatch fields.");
  if (Object.keys(parsed.scientificPatch).some(key => envelopeKeys.has(key) || declarations.has(key)))
    fail("Scientific patch cannot inherit or overwrite current declarations, envelopes, tool requests, format patches or engine metadata.");
  const scientific = Object.fromEntries(Object.entries(baseline.body).filter(([key]) => !declarations.has(key)));
  const merged = mergeScientificCorrection(scientific, parsed.scientificPatch) as Record<string, unknown>;
  const body: Record<string, unknown> = { ...merged, action: parsed.action, read: parsed.read, reason: parsed.reason,
    ...(parsed.boundaryComplete !== undefined ? { boundaryComplete: parsed.boundaryComplete } : {}),
    ...(parsed.onExhaustion !== undefined ? { onExhaustion: parsed.onExhaustion } : {}) };
  return { body, audit: { schemaVersion: "v4-scientific-correction-audit-v1", baseline: baseline.binding,
    patchSha256: sha(JSON.stringify(parsed.scientificPatch)), mergedResponseSha256: sha(JSON.stringify(body)),
    submittedPatch: structuredClone(parsed),
    scientificReviewComplete: true,
    boundary: "Explicit API scientific changes to an unaccepted baseline; all omitted scientific values remain exact. Original raw patch and rejected baseline remain in the immutable attempt journal. This audit is not acceptance, independent review or scientific support." } };
}
