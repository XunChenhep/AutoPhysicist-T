import { createHash } from "node:crypto";
import { remainingReadingBudgetInstructions, workspaceRetrievalBudgetInstructions } from "./workspaceRetrievalBudget.js";
import { isDeepStrictEqual } from "node:util";
import type { V4Artifact, V4Attempt, V4LimitedReportReadingHistory, V4ProviderRequest, V4Session } from "./types.js";
import type { V4PreparedInput } from "./stageProtocol.js";
import { CONTEXT_RECOVERY_POLICY, hasContextRecoveryPolicy } from "./contextRecoveryPolicy.js";
import { V4OperatorActionRequired } from "./manualResearchPolicy.js";
import { decodeLosslessContext, LOSSLESS_CONTEXT_INSTRUCTIONS } from "./losslessContextEncoding.js";
import { encodeResearchPromptSections, LOSSLESS_RESEARCH_CONTEXT_LABEL } from "./losslessPromptSections.js";
import { evidenceTextRepresentation } from "./evidenceTextRepresentation.js";
import { executionRuntimeBindingIssues } from "./executionRuntimeBinding.js";
import { CONTEXT_ADMISSION_POLICY, admissionRecord, hasContextAdmissionPolicy } from "./contextAdmissionPolicy.js";
import { requestMaintenanceContextProbe } from "./maintenanceContextProbe.js";
import { hasFlowHardeningPolicy, FLOW_HARDENING_POLICY } from "./flowHardeningPolicy.js";
import { sameStageCorrectionAdmission } from "./sameStageCorrection.js";
import { responseCorrectionGuidance } from "./responseRecoveryGuidance.js";
import { stageContinuationAdmission, stageContinuationGuidance } from "./stageContinuityAdmission.js";
import { hasProviderInputAdmission } from "./providerInputAdmission.js";
import { MODEL_CAPACITY_REQUEST_BYTES } from "../../../shared/model-capacity.mjs";

export const CONTEXT_READING_KIND = "context_evidence_reading_note";
export const CONTEXT_READING_VERSION = "v4-context-evidence-reading-v1";
export const LIMITED_REPORT_READING_VIEW = "v4-limited-report-prior-synthesis-reading-v1";
const rec = (x: unknown): Record<string, unknown> => x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : {};
const sha = (x: string) => createHash("sha256").update(x).digest("hex");
const canonical = (x: unknown): string => Array.isArray(x) ? `[${x.map(canonical).join(",")}]`
  : x && typeof x === "object" ? `{${Object.entries(x).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}` : JSON.stringify(x) ?? "null";
type Fields = Pick<V4PreparedInput, "readArtifactIds" | "responseTemplate" | "sourceReceipts" | "contextAdmission">;
interface Unit { unitId: string; artifactId: string; artifactSha256: string; outputId: string; sha256: string; bytes: number; text: string }
const identity = (unit: Unit) => ({ unitId: unit.unitId, artifactId: unit.artifactId, artifactSha256: unit.artifactSha256,
  outputId: unit.outputId, sha256: unit.sha256, bytes: unit.bytes });
const noteMode = (stage: string) => stage.endsWith("_review") ? "fresh_context_same_model" : "author_reading";

function units(request: V4ProviderRequest, selected: V4Artifact[]): Unit[] {
  return selected.flatMap(a => {
    const record = rec(a.content.record);
    if (a.kind !== "external_evidence" || a.author !== "local_mechanical" || a.content.admission !== "engine_observed"
      || record.schemaVersion !== "v4-execution-receipt-v1" || executionRuntimeBindingIssues(request.artifacts, record).length
      || !Array.isArray(record.outputs)) return [];
    const outputs = record.outputs.map(rec);
    // The execution receipt deliberately uses null for uncontracted files (for
    // example runtime caches). Null is not an output identity or reading unit.
    // Keep these files in the complete receipt/projection and still authenticate
    // their text; never repair the immutable receipt by dropping incidental files.
    const identifiedOutputs = outputs.filter(output => output.outputId !== null);
    if (identifiedOutputs.some(output => typeof output.outputId !== "string" || !output.outputId.trim()))
      throw new V4OperatorActionRequired("Context recovery found a missing or invalid execution output identity; only an explicit null may denote an uncontracted file.");
    if (new Set(identifiedOutputs.map(output => output.outputId)).size !== identifiedOutputs.length)
      throw new V4OperatorActionRequired("Context recovery found duplicate execution output identities.");
    return outputs.flatMap(output => {
      if (output.text === undefined) return []; // Binary bytes are not a claimed complete text read.
      if (typeof output.text !== "string")
        throw new V4OperatorActionRequired("Context recovery found an invalid execution output text representation.");
      const bytes = Buffer.byteLength(output.text);
      if (output.sha256 !== sha(output.text))
        throw new V4OperatorActionRequired("Context recovery output text does not match its immutable execution hash.");
      if (!Number.isSafeInteger(output.bytes) || output.bytes !== bytes)
        throw new V4OperatorActionRequired("Context recovery output text does not match its immutable execution byte length.");
      if (output.outputId === null || !output.text.length) return [];
      return [{ unitId: sha(JSON.stringify([a.id, a.sha256, output.outputId, output.sha256])), artifactId: a.id,
        artifactSha256: a.sha256, outputId: output.outputId as string, sha256: output.sha256 as string, bytes, text: output.text }];
    });
  });
}

function validateNote(note: unknown, unit: Unit): void {
  const n = rec(note);
  if (Object.keys(n).sort().join() !== "excerpts,findings,limitations,status,unitId" || n.unitId !== unit.unitId
    || !["read", "read_with_limitations", "unusable"].includes(String(n.status))
    || typeof n.findings !== "string" || !n.findings.trim() || !Array.isArray(n.limitations)
    || n.limitations.some(v => typeof v !== "string" || !v.trim())
    || !Array.isArray(n.excerpts) || !n.excerpts.length || n.excerpts.length > CONTEXT_RECOVERY_POLICY.maximumExcerptCount
    || Buffer.byteLength(JSON.stringify(n)) > CONTEXT_RECOVERY_POLICY.maximumNoteBytes)
    throw new Error("Each complete output requires a bounded authored reading note, actual limitations and exact excerpts; no local scientific summary.");
  for (const value of n.excerpts) {
    const quote = rec(value), start = Number(quote.start), end = Number(quote.end);
    if (Object.keys(quote).sort().join() !== "end,start,text" || !Number.isSafeInteger(quote.start) || !Number.isSafeInteger(quote.end)
      || start < 0 || end <= start || end > unit.text.length || typeof quote.text !== "string" || !quote.text.trim()
      || unit.text.slice(start, end) !== quote.text) throw new Error("Output evidence excerpt must exactly match its declared UTF-16 interval; no rewritten numbers or invented coverage.");
  }
}

function notesFor(request: V4ProviderRequest, sourceUnits: Unit[]) {
  const found = new Map<string, { artifact: V4Artifact; note: Record<string, unknown> }>();
  for (const artifact of request.artifacts.filter(a => a.kind === CONTEXT_READING_KIND && a.stageId === request.stageId)) {
    const body = artifact.content, binding = rec(body.readingBinding);
    if (artifact.author !== "externally_supplied" || artifact.sha256 !== sha(canonical(body))
      || body.schemaVersion !== CONTEXT_READING_VERSION || artifact.id !== `context-reading:${binding.attemptId}`
      || !isDeepStrictEqual(binding.policy, request.contextRecoveryPolicy) || !isDeepStrictEqual(binding.subject, request.subject)
      || body.mode !== noteMode(request.stageId) || !Array.isArray(body.notes) || !Array.isArray(binding.units)
      || body.notes.length !== binding.units.length || !/^[a-f0-9]{64}$/.test(String(binding.promptSha256))
      || !/^[a-f0-9]{64}$/.test(String(binding.inputFingerprint)))
      throw new V4OperatorActionRequired("Stored context reading lost its stage, policy or immutable binding; do not infer coverage.");
    body.notes.forEach((value, index) => {
      const note = rec(value), unit = sourceUnits.find(u => u.unitId === note.unitId);
      if (!unit || !isDeepStrictEqual(identity(unit), (binding.units as unknown[])[index]) || found.has(unit.unitId))
        throw new V4OperatorActionRequired("Stored context reading has missing, changed or duplicated output coverage.");
      validateNote(note, unit); found.set(unit.unitId, { artifact, note });
    });
  }
  return found;
}

/** A declared view only. Source artifacts and execution receipts never change. */
function projection(selected: V4Artifact[], sourceUnits: Unit[], include: Set<string>, notes: ReturnType<typeof notesFor>): V4Artifact[] {
  return selected.map(original => {
    const own = sourceUnits.filter(u => u.artifactId === original.id);
    if (!own.length) return original;
    const copy = structuredClone(original), record = rec(copy.content.record);
    record.outputs = (record.outputs as unknown[]).map(value => {
      const output = rec(value), unit = own.find(u => u.outputId === output.outputId);
      if (!unit || include.has(unit.unitId)) return output;
      const read = notes.get(unit.unitId), result = { ...output }; delete result.text;
      result.textRepresentation = { ...identity(unit), suppliedAs: read ? "prior_current_stage_complete_read_not_resupplied" : "not_read_in_this_request",
        ...(read ? { readingArtifactId: read.artifact.id, readingArtifactSha256: read.artifact.sha256, note: read.note } : {}),
        notice: "Original output text remains immutable. This descriptor is not complete text or proof of scientific support; excerpts are only the API-selected evidence." };
      if (result.rawRepresentation) result.rawRepresentation = { ...rec(result.rawRepresentation), suppliedAs: "original_bytes_archived_not_resupplied" };
      return result;
    });
    copy.content.contextRepresentation = "complete_receipt_metadata_with_explicit_per_output_text_coverage";
    return copy;
  });
}

function splitJoint(prompt: string): { prefix: string; sections: Record<string, unknown> } | null {
  const marker = `${LOSSLESS_RESEARCH_CONTEXT_LABEL} `, lines = prompt.split("\n"), at = lines.findIndex(l => l.startsWith(marker));
  if (at < 0) return null;
  if (lines.filter(l => l.startsWith(marker)).length !== 1) throw new Error("Ambiguous context sections.");
  const sections = rec(decodeLosslessContext(JSON.parse(lines[at].slice(marker.length))));
  lines.splice(at, 1); return { prefix: lines.join("\n").trimEnd(), sections };
}

/** Authenticate persisted author reads AND the accepted synthesis using them.
 * Missing proof disables this optimization; it grants no scientific pass. */
export function limitedReportReadingHistory(session: Pick<V4Session, "attempts" | "artifacts" | "stages" | "contextRecoveryPolicy" | "contextEconomyPolicy">): V4LimitedReportReadingHistory | undefined {
  const byId = new Map(session.artifacts.map(a => [a.id, a]));
  const verify = (attempt: V4Attempt) => {
    const p = attempt.preparedInput;
    if (!p || p.protocolId !== "manual-research-v1" || attempt.stageId !== "evidence_synthesis"
      || !attempt.response || sha(attempt.response) !== attempt.responseSha256 || sha(p.prompt) !== p.promptSha256) throw new Error("Unbound history");
    const lines = p.prompt.split("\n").filter(l => l.startsWith("REQUEST_BINDING "));
    if (lines.length !== 1) throw new Error("Ambiguous binding");
    const binding = rec(JSON.parse(lines[0].slice("REQUEST_BINDING ".length)));
    if (binding.stageId !== attempt.stageId || binding.inputFingerprint !== attempt.inputFingerprint
      || !isDeepStrictEqual(binding.subject, attempt.subject)) throw new Error("Changed history binding");
    const joint = splitJoint(p.prompt);
    if (!joint || !Array.isArray(joint.sections.AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS)) throw new Error("Incomplete history");
    return { prepared: p, body: rec(JSON.parse(attempt.response)), sections: joint.sections,
      selected: joint.sections.AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS as V4Artifact[] };
  };
  for (const attempt of [...session.attempts].reverse().filter(a => a.stageId === "evidence_synthesis" && a.status === "accepted")) {
    try {
      const prior = verify(attempt), body = prior.body;
      const assessment = byId.get("evidence_synthesis:evidence_synthesis");
      if (!assessment || assessment.author !== "externally_supplied" || assessment.stageId !== "evidence_synthesis"
        || !session.stages.evidence_synthesis?.acceptedArtifactIds.includes(assessment.id)
        || assessment.sha256 !== sha(canonical(assessment.content)) || body.stageId !== "evidence_synthesis"
        || !["advance", "close_evidence_insufficient", "close_invalid_premise"].includes(String(body.disposition))
        || !Array.isArray(body.artifacts) || !body.artifacts.some(a => rec(a).kind === assessment.kind && isDeepStrictEqual(rec(a).content, assessment.content))
        || !isDeepStrictEqual(rec(body.decision).readArtifactIds, prior.prepared.readArtifactIds)) continue;
      const request = { stageId: "evidence_synthesis", subject: attempt.subject, artifacts: session.artifacts,
        contextRecoveryPolicy: session.contextRecoveryPolicy } as V4ProviderRequest;
      const sourceUnits = units(request, session.artifacts), notes = notesFor(request, sourceUnits);
      const coverage = rec(prior.sections.CONTEXT_READING_COVERAGE);
      if (!sourceUnits.length || notes.size !== sourceUnits.length || coverage.stageId !== "evidence_synthesis" || coverage.mode !== "author_reading"
        || !isDeepStrictEqual(coverage.units, sourceUnits.map(identity)) || !isDeepStrictEqual(coverage.pendingUnitIds, [])) continue;
      const authorities = prior.selected.map(a => {
        const original = byId.get(a.id);
        if (!original || original.sha256 !== a.sha256 || original.sha256 !== sha(canonical(original.content))) throw new Error("Changed authority");
        return { id: a.id, sha256: a.sha256 };
      });
      if (new Set(authorities.map(a => a.id)).size !== authorities.length
        || !isDeepStrictEqual(prior.prepared.readArtifactIds, authorities.map(a => a.id))) continue;
      const expected = projection(session.artifacts.map(a => evidenceTextRepresentation(a, false, session)), sourceUnits, new Set(), notes);
      for (const unit of sourceUnits) if (!isDeepStrictEqual(prior.selected.find(a => a.id === unit.artifactId), expected.find(a => a.id === unit.artifactId)))
        throw new Error("Assessment did not receive these notes");
      const readings: V4LimitedReportReadingHistory["readings"] = [];
      for (const artifact of [...new Map([...notes.values()].map(n => [n.artifact.id, n.artifact])).values()]) {
        const reading = session.attempts.find(a => a.id === rec(artifact.content.readingBinding).attemptId);
        if (!reading || reading.status !== "reading_recorded" || !isDeepStrictEqual(reading.subject, attempt.subject)
          || session.attempts.indexOf(reading) >= session.attempts.indexOf(attempt)) throw new Error("No prior recorded reading");
        const packet = verify(reading);
        const materialized = materializeContextReading(reading.response!, { ...request, attemptId: reading.id,
          inputFingerprint: reading.inputFingerprint, preparedInput: packet.prepared });
        if (!materialized || materialized.id !== artifact.id || !isDeepStrictEqual(materialized.content, artifact.content)) throw new Error("Unbound reading artifact");
        const supplied = packet.prepared.responseTemplate.units as unknown[];
        if (!isDeepStrictEqual(rec(packet.sections.CONTEXT_READING_COVERAGE).suppliedUnits, supplied)) throw new Error("Missing supplied coverage");
        for (const declared of supplied) {
          const unit = sourceUnits.find(u => u.unitId === rec(declared).unitId)!;
          const output = rec(packet.selected.find(a => a.id === unit.artifactId)?.content.record).outputs;
          const matches = Array.isArray(output) ? output.map(rec).filter(o => o.outputId === unit.outputId) : [];
          if (matches.length !== 1 || matches[0].text !== unit.text || matches[0].sha256 !== unit.sha256) throw new Error("Historical prompt did not supply complete output");
        }
        readings.push({ artifactId: artifact.id, artifactSha256: artifact.sha256, attemptId: reading.id,
          promptSha256: packet.prepared.promptSha256, responseSha256: reading.responseSha256! });
      }
      return { version: LIMITED_REPORT_READING_VIEW, subject: structuredClone(attempt.subject), authorities, readings,
        assessment: { artifactId: assessment.id, artifactSha256: assessment.sha256, attemptId: attempt.id,
          promptSha256: prior.prepared.promptSha256, responseSha256: attempt.responseSha256! } };
    } catch { /* No trustworthy prior coverage: keep the existing full-reading route. */ }
  }
  return undefined;
}

/** Limited Final Report is presentation, not another scientific judgment. All
 * non-output authorities/adverse evidence remain unchanged in this view. */
export function reuseLimitedReportReading(request: V4ProviderRequest, prompt: string): string {
  const history = request.limitedReportReadingHistory;
  if (request.stageId !== "final_report" || !request.forwardRuntimePolicy || !request.forwardCompletion || !request.manualProvider
    || !hasContextRecoveryPolicy(request) || history?.version !== LIMITED_REPORT_READING_VIEW
    || !isDeepStrictEqual(history.subject, request.subject)
    || request.artifacts.some(a => a.kind === CONTEXT_READING_KIND && a.stageId === "final_report")) return prompt;
  try {
    const joint = splitJoint(prompt), byId = new Map(request.artifacts.map(a => [a.id, a]));
    if (!joint || !Array.isArray(joint.sections.AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS)
      || history.authorities.some(a => byId.get(a.id)?.sha256 !== a.sha256)
      || byId.get(history.assessment.artifactId)?.sha256 !== history.assessment.artifactSha256) return prompt;
    const selected = joint.sections.AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS as V4Artifact[];
    if (!selected.some(a => a.id === history.assessment.artifactId)) return prompt;
    const sourceUnits = units(request, request.artifacts.filter(a => selected.some(s => s.id === a.id)));
    const notes = notesFor({ ...request, stageId: "evidence_synthesis" }, sourceUnits);
    if (!sourceUnits.length || notes.size !== sourceUnits.length || [...notes.values()].some(n => !history.readings.some(h =>
      h.artifactId === n.artifact.id && h.artifactSha256 === n.artifact.sha256 && h.promptSha256 === rec(n.artifact.content.readingBinding).promptSha256))) return prompt;
    const projected = projection(selected, sourceUnits, new Set(), notes);
    for (const a of projected) if (sourceUnits.some(u => u.artifactId === a.id)) {
      for (const output of rec(a.content.record).outputs as Record<string, unknown>[]) if (output.textRepresentation) {
        const descriptor = rec(output.textRepresentation);
        descriptor.suppliedAs = "prior_evidence_synthesis_reading_not_current_stage_read_or_independent_review";
        descriptor.assessment = history.assessment;
      }
    }
    const notice = "REPORT-ONLY PRIOR READING VIEW: original execution output text is NOT reread in this request. Complete API-authored Evidence Synthesis reading notes, exact excerpts, immutable output identities and the accepted synthesis are supplied. This is NOT current-stage complete raw reading, NOT independent review and NOT new scientific acceptance. Preserve all limitations, failed reviews and unresolved claims; do not turn a prior reading or accepted limited assessment into evidence support.";
    const result = `${joint.prefix}\n\n${notice}\n\n${encodeResearchPromptSections({ ...joint.sections,
      AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS: projected,
      READ_MANIFEST: (joint.sections.READ_MANIFEST as Record<string, unknown>[]).map(row => sourceUnits.some(u => u.artifactId === row.id)
        ? { ...row, representation: "complete_receipt_metadata_and_prior_synthesis_notes_not_current_raw_output_read" } : row),
      LIMITED_REPORT_PRIOR_READING: { ...history, units: sourceUnits.map(identity), scientificAcceptance: false, currentStageRawOutputRead: false } })}`;
    const limit = Math.min(hasProviderInputAdmission(request) ? MODEL_CAPACITY_REQUEST_BYTES : request.manualProvider.contextTokens - request.manualProvider.maxOutputTokens - request.manualProvider.safetyTokens,
      request.contextRecoveryLimit?.stageId === request.stageId ? request.contextRecoveryLimit.inputBytes : Infinity);
    return Buffer.byteLength(result) <= limit ? result : prompt;
  } catch { return prompt; }
}

/** Called before reservation. Complete normal input wins; recovery is bounded
 * by the SAME quotas and must prove its entire remaining path fits. */
function recoverCompleteContext(request: V4ProviderRequest, prompt: string, fields: Fields): { prompt: string; fields: Fields } {
  if (!hasContextRecoveryPolicy(request) || !request.manualProvider) return { prompt, fields };
  const limit = Math.min(hasProviderInputAdmission(request) ? MODEL_CAPACITY_REQUEST_BYTES : request.manualProvider.contextTokens - request.manualProvider.maxOutputTokens - request.manualProvider.safetyTokens,
    request.contextRecoveryLimit?.stageId === request.stageId ? request.contextRecoveryLimit.inputBytes : Infinity);
  if (Buffer.byteLength(prompt) <= limit && !request.artifacts.some(a => a.kind === CONTEXT_READING_KIND && a.stageId === request.stageId)) return { prompt, fields };
  const joint = splitJoint(prompt);
  if (!joint) {
    if (Buffer.byteLength(prompt) > limit && request.contextRecoveryLimit?.stageId === request.stageId)
      throw new V4OperatorActionRequired(`Context capacity recovery: this request has no complete output-batching representation and exceeds the smaller recovery target ${limit} bytes. No identical provider resend.`);
    return { prompt, fields };
  }
  const selected = joint.sections.AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS as V4Artifact[];
  if (!Array.isArray(selected)) return { prompt, fields };
  const raw = request.artifacts.filter(a => selected.some(s => s.id === a.id));
  const sourceUnits = units(request, raw), previous = notesFor(request, sourceUnits);
  if (!previous.size && Buffer.byteLength(prompt) <= limit) return { prompt, fields };
  if (!sourceUnits.length || sourceUnits.reduce((n, u) => n + u.bytes, 0) < CONTEXT_RECOVERY_POLICY.minimumLargeEvidenceBytes)
    throw new V4OperatorActionRequired(`Context capacity recovery exhausted: ${Buffer.byteLength(prompt)} input bytes exceed ${limit}; no complete eligible execution-output batching path. No provider call reserved or evidence removed.`);
  const represented = selected.map(a => evidenceTextRepresentation(a, false, request));
  const finalSections = { ...joint.sections, AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS: projection(represented, sourceUnits, new Set(), previous),
    READ_MANIFEST: (joint.sections.READ_MANIFEST as Record<string, unknown>[]).map(row => sourceUnits.some(u => u.artifactId === row.id)
      ? { ...row, representation: "complete_receipt_metadata_and_current_stage_reading_notes_not_full_output_text" } : row),
    CONTEXT_READING_COVERAGE: { stageId: request.stageId, mode: noteMode(request.stageId), units: sourceUnits.map(identity),
      pendingUnitIds: sourceUnits.filter(u => !previous.has(u.unitId)).map(u => u.unitId) } };
  const notice = "CONTEXT RECOVERY: original execution output text is not reread in this final assessment request. Complete current-stage reading notes and exact API-selected excerpts are supplied with receipt metadata. Read these declared representations only. A note is not a passed scientific review; missing decisive evidence remains unresolved. Do not claim simultaneous full raw-text inspection, inherit an author's independence, or promote unsupported claims. Every adverse review, frozen plan and code authority remains complete. This notice qualifies the generic complete-input wording only for the explicitly listed output-text representations.";
  const finalPrompt = `${joint.prefix}\n\n${notice}\n\n${encodeResearchPromptSections(finalSections)}`;
  const pending = sourceUnits.filter(u => !previous.has(u.unitId));
  if (!pending.length) {
    if (Buffer.byteLength(finalPrompt) > limit) throw new V4OperatorActionRequired(`Context capacity recovery final assessment still exceeds ${limit} input bytes; complete notes retained, no scientific acceptance inferred.`);
    return { prompt: finalPrompt, fields: { ...fields, responseTemplate: { ...fields.responseTemplate,
      contextRecovery: { policy: request.contextRecoveryPolicy, mode: "assessment_after_complete_current_stage_reading", coverage: sourceUnits.map(identity) } } } };
  }
  // Worst-case JSON escaping of each authored note is reserved BEFORE reading.
  if (Buffer.byteLength(finalPrompt) + pending.length * (CONTEXT_RECOVERY_POLICY.maximumNoteBytes * 2 + 2000) > limit)
    throw new V4OperatorActionRequired(`Context capacity recovery cannot fit the complete final authorities plus all bounded notes within ${limit} bytes. No reading call reserved.`);
  const readingPacket = (batch: Unit[]) => {
    const coverage = batch.map(identity), batchId = sha(JSON.stringify(coverage)), include = new Set(batch.map(u => u.unitId));
    const responseTemplate: Record<string, unknown> = { templateKind: CONTEXT_READING_VERSION, batchId, mode: noteMode(request.stageId), units: coverage,
      noteByteLimit: CONTEXT_RECOVERY_POLICY.maximumNoteBytes,
      envelope: { schemaVersion: CONTEXT_READING_VERSION, batchId, inputFingerprint: request.inputFingerprint, mode: noteMode(request.stageId),
        notes: coverage.map(u => ({ unitId: u.unitId, status: "read | read_with_limitations | unusable", findings: "Authored substantive findings including adverse results; no fabricated final verdict.", limitations: [],
          excerpts: [{ start: 0, end: 1, text: "Choose exact decisive output text; use UTF-16 offsets, not byte offsets." }] })) } };
    // A bounded replacement must retain the complete rejected-answer diagnostic.
    // Its reading-only envelope takes precedence over the generic correction instruction.
    const packet = [...responseCorrectionGuidance(request), "BOUNDED EXECUTION-EVIDENCE READING. This is a counted material-reading substep, not stage acceptance, a new execution, or a passed review. Read ALL text of EVERY selected complete output against all supplied frozen authorities. Other outputs are explicitly unread here; original files are preserved. No network or code execution is authorized. Return only the supplied envelope with authored findings, uncertainties and exact decisive evidence excerpts. Never omit a failure because it is inconvenient.",
      ...workspaceRetrievalBudgetInstructions(request, false),
      ...(!(hasFlowHardeningPolicy(request) && request.stageId === "evidence_synthesis") ? remainingReadingBudgetInstructions(request) : []),
      `Reading mode: ${noteMode(request.stageId)}. At a review stage use the fresh reviewer context, never the author's private conversation. These notes belong only to this stage; they do not establish another stage's reading or independent provenance. Each note is bounded by ${CONTEXT_RECOVERY_POLICY.maximumNoteBytes} UTF-8 JSON bytes. If no adequate decisive evidence selection fits, say so in limitations; never assert final support.`,
      ...(hasFlowHardeningPolicy(request) && request.stageId === "evidence_synthesis" ? [
        `JOINT SYNTHESIS PLAN: remaining original quota ${JSON.stringify(request.remainingReadingBudget)}. Complete all output reading and one final assessment; additionally preserve up to two available material follow-ups for a necessary prior-work lookup and its judgment. Reading and tool follow-ups share this quota. If full reading consumes the remaining allowance, explicitly disclose that further novelty evidence cannot be obtained within this stage; do not claim an unperformed search. No tool is authorized inside this reading-only packet.`,
      ] : []),
      LOSSLESS_CONTEXT_INSTRUCTIONS,
      `REQUEST_BINDING ${JSON.stringify({ stageId: request.stageId, subject: request.subject, inputFingerprint: request.inputFingerprint, repairIssues: request.repairIssues })}`,
      encodeResearchPromptSections({ AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS: projection(represented, sourceUnits, include, previous),
        READ_MANIFEST: fields.readArtifactIds.map(id => ({ id, representation: sourceUnits.some(u => u.artifactId === id) ? "explicit_complete_output_batch_and_receipt_metadata" : "complete_json" })),
        OMITTED_IDENTITIES_NOT_READ: joint.sections.OMITTED_IDENTITIES_NOT_READ, MECHANICAL_SCOPE_PROJECTION_NOT_NEW_SCIENCE: joint.sections.MECHANICAL_SCOPE_PROJECTION_NOT_NEW_SCIENCE ?? null,
        CONTEXT_READING_COVERAGE: { suppliedUnits: coverage, otherUnits: sourceUnits.filter(u => !include.has(u.unitId)).map(identity) }, RESPONSE_STRUCTURE: responseTemplate })].join("\n\n");
    return { prompt: packet, fields: { ...fields, responseTemplate } };
  };
  const batches: Unit[][] = [];
  for (const unit of pending) {
    const prior = batches.at(-1);
    if (prior && Buffer.byteLength(readingPacket([...prior, unit]).prompt) <= limit) prior.push(unit);
    else {
      if (Buffer.byteLength(readingPacket([unit]).prompt) > limit)
        throw new V4OperatorActionRequired(`Context capacity recovery: complete output ${unit.outputId} with its scientific authorities cannot fit ${limit} input bytes. No partial file was called a complete read or sent.`);
      batches.push([unit]);
    }
  }
  const budget = request.remainingReadingBudget, access = batches.length + (request.kind === "artifact_access" ? 1 : 0);
  if (!budget || budget.requests < batches.length + 1 || budget.artifactAccess < access)
    throw new V4OperatorActionRequired(`Context capacity recovery needs ${batches.length} complete reading batch(es) plus one assessment; remaining original requests=${budget?.requests ?? 0}, material accesses=${budget?.artifactAccess ?? 0}. No call reserved, quota reset or science rerun.`);
  const result = readingPacket(batches[0]);
  const evidenceReserve = hasFlowHardeningPolicy(request) && request.stageId === "evidence_synthesis"
    && !request.artifacts.some(a => a.stageId === request.stageId && rec(rec(a.content.record).workspaceToolBinding).outcome === "completed")
    ? FLOW_HARDENING_POLICY.synthesisEvidenceReserve : 0;
  result.fields.responseTemplate.recoveryPlan = { remainingBatches: batches.length, remainingRequestsIncludingAssessment: batches.length + 1,
    contributionFollowupReserve: evidenceReserve, jointPlanFits: budget.requests >= batches.length + 1 + evidenceReserve && budget.artifactAccess >= access + evidenceReserve,
    originalInputBytes: Buffer.byteLength(prompt), inputByteLimit: limit, finalAssessmentWorstCaseBytes: Buffer.byteLength(finalPrompt) + pending.length * (CONTEXT_RECOVERY_POLICY.maximumNoteBytes * 2 + 2000) };
  return result;
}

/** A byte-risk exception changes admission, NEVER the declared model capacity.
 * The original complete prompt is sent unchanged. Its fallback is checked before
 * the first attempt, and no second risk-band probe is allowed at the same stage. */
export function recoverContextInput(request: V4ProviderRequest, prompt: string, fields: Fields): { prompt: string; fields: Fields } {
  const prefix = [...responseCorrectionGuidance(request, prompt, fields.responseTemplate), ...stageContinuationGuidance(request)].join("\n\n");
  if (prefix && !prompt.startsWith(`${prefix}\n\n`)) prompt = `${prefix}\n\n${prompt}`;
  if (hasProviderInputAdmission(request)) {
    // Byte counts do not predict token fit. Only a recorded provider rejection
    // or an already-started complete reading path invokes bounded recovery.
    const recovery = request.contextRecoveryLimit?.stageId === request.stageId
      || request.artifacts.some(a => a.kind === CONTEXT_READING_KIND && a.stageId === request.stageId);
    const result = recovery ? recoverCompleteContext(request, prompt, fields) : { prompt, fields };
    return { prompt: result.prompt, fields: { ...result.fields, contextAdmission: admissionRecord(request, result.prompt) } };
  }
  if (!hasContextAdmissionPolicy(request)) return recoverCompleteContext(request, prompt, fields);
  const bytes = Buffer.byteLength(prompt), alreadyReading = request.artifacts.some(a => a.kind === CONTEXT_READING_KIND && a.stageId === request.stageId);
  const correction = bytes > CONTEXT_ADMISSION_POLICY.softInputBytes ? sameStageCorrectionAdmission(request, prompt) : null;
  const continuation = bytes > CONTEXT_ADMISSION_POLICY.softInputBytes ? stageContinuationAdmission(request, prompt) : null;
  const maintenance = bytes > CONTEXT_ADMISSION_POLICY.softInputBytes && bytes <= CONTEXT_ADMISSION_POLICY.splitInputBytes
    ? requestMaintenanceContextProbe(request) : undefined;
  const candidate = bytes > CONTEXT_ADMISSION_POLICY.softInputBytes && bytes <= CONTEXT_ADMISSION_POLICY.splitInputBytes
    && (!request.contextRiskProbeUsed || !!maintenance) && request.contextRecoveryLimit?.stageId !== request.stageId && !alreadyReading;
  const annotate = (result: { prompt: string; fields: Fields }, fallback: Parameters<typeof admissionRecord>[2] = "not_needed", count = 0) => ({
    prompt: result.prompt, fields: { ...result.fields, contextAdmission: admissionRecord(request, result.prompt, fallback, count, count) } });
  let conservative: { prompt: string; fields: Fields };
  try { conservative = recoverCompleteContext(request, prompt, fields); }
  catch (error) {
    // An unavailable complete-reading representation has an explicit forward
    // factual-report fallback. Corrupt identities/quotes are never waived.
    if ((candidate || correction || continuation) && request.forwardRuntimePolicy && error instanceof V4OperatorActionRequired && error.message.startsWith("Context capacity recovery"))
      return annotate({ prompt, fields }, "forward_limited_report");
    throw error;
  }
  if (correction || continuation) return annotate({ prompt, fields }, "forward_limited_report");
  if (!candidate) return annotate(conservative);
  if (conservative.fields.responseTemplate.templateKind === CONTEXT_READING_VERSION) {
    const batches = Number(rec(conservative.fields.responseTemplate.recoveryPlan).remainingBatches), budget = request.remainingReadingBudget;
    const followingCalls = batches + 1, currentMaterial = request.kind === "artifact_access" ? 1 : 0;
    const reserve = Number(rec(conservative.fields.responseTemplate.recoveryPlan).contributionFollowupReserve ?? 0);
    if (!budget || budget.requests < followingCalls + 1 + reserve || budget.artifactAccess < followingCalls + currentMaterial + reserve)
      return annotate(conservative); // Read directly; do not spend the only safe route on a speculative send.
    return annotate({ prompt, fields }, "complete_output_reading", followingCalls);
  }
  // Non-output stages retain their existing bounded technical/Final route.
  if (request.forwardRuntimePolicy) return annotate({ prompt, fields }, "forward_limited_report");
  return annotate(conservative);
}

/** The controller calls this only for the exact saved response and prepared input. */
export function materializeContextReading(raw: string, request: V4ProviderRequest): { id: string; content: Record<string, unknown> } | null {
  const template = request.preparedInput?.responseTemplate;
  if (template?.templateKind !== CONTEXT_READING_VERSION) return null;
  if (!hasContextRecoveryPolicy(request)) throw new Error("No bound context recovery policy.");
  const body = rec(JSON.parse(raw)), sourceUnits = units(request, request.artifacts), declared = template.units;
  if (Object.keys(body).sort().join() !== "batchId,inputFingerprint,mode,notes,schemaVersion" || body.schemaVersion !== CONTEXT_READING_VERSION
    || body.batchId !== template.batchId || body.inputFingerprint !== request.inputFingerprint || body.mode !== noteMode(request.stageId)
    || !Array.isArray(declared) || !Array.isArray(body.notes) || body.notes.length !== declared.length)
    throw new Error("Context reading response must bind the exact batch, stage, fingerprint, mode and every supplied complete output.");
  const coverage = body.notes.map((value, index) => {
    const unit = sourceUnits.find(u => u.unitId === rec(value).unitId);
    if (!unit || !isDeepStrictEqual(identity(unit), declared[index])) throw new Error("Unknown, altered, reordered or incomplete context reading coverage.");
    validateNote(value, unit); return identity(unit);
  });
  if (new Set(coverage.map(u => u.unitId)).size !== coverage.length) throw new Error("Duplicate context reading coverage.");
  return { id: `context-reading:${request.attemptId}`, content: { ...body, readingBinding: { attemptId: request.attemptId,
    inputFingerprint: request.inputFingerprint, promptSha256: request.preparedInput!.promptSha256, policy: request.contextRecoveryPolicy,
    subject: request.subject, units: coverage } } };
}
