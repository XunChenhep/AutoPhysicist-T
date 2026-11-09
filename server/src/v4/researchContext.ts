import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { V4ResultValidationError, V4_SCIENTIFIC_REFERENCE_FIELDS, V4_PROVENANCE_ONLY_FIELDS, V4_STAGE_IDS } from "./contract.js";
import { FULL_TEXT_READING_KIND, isFullTextLibrary, validatedReadingNotes } from "./fullTextReading.js";
import { isFullTextResourceArtifact } from "./fullTextResources.js";
import { admittedLiveLiteratureReceipts } from "./liveLiteratureEvidence.js";
import { readResearchPromptSection } from "./losslessPromptSections.js";
import { calculationNoveltyDeferralEnabled } from "./researchAuthoringGuidance.js";
import type { V4Artifact, V4ContextReadingHistory, V4ProviderRequest, V4Session } from "./types.js";
import { researchRequiredInputKinds } from "./researchRequiredInputs.js";
import { hasEvidenceIntegrityPolicy } from "./evidenceIntegrityPolicy.js";
import { hasSourceAssessmentPolicy, sourceAssessmentReferenceView } from "./sourceAssessmentPolicy.js";
import { hasContextEconomyPolicy, contextEconomyVersion, IDENTITY_ONLY_LITERATURE_STAGES, CONTEXT_ECONOMY_POLICY } from "./contextEconomyPolicy.js";
import { hasDataSupplyPolicy } from "./dataSupplyPolicy.js";
import { validatedDataSupplyResources } from "./dataSupplyResources.js";

const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";

/** Reconstruct prior coverage only from exact persisted accepted responses and their exact prepared read manifests. */
export function researchContextReadingHistory(session: Pick<V4Session, "attempts" | "artifacts">): V4ContextReadingHistory[] {
  const byId = new Map(session.artifacts.map(artifact => [artifact.id, artifact]));
  const history: V4ContextReadingHistory[] = [];
  for (const attempt of session.attempts) {
    const prepared = attempt.preparedInput;
    if (attempt.status !== "accepted" || !prepared || prepared.protocolId !== "manual-research-v1" || !attempt.response || sha(attempt.response) !== attempt.responseSha256
      || sha(prepared.prompt) !== prepared.promptSha256) continue;
    try {
      const response = rec(JSON.parse(attempt.response)), decision = rec(response.decision);
      if (response.stageId !== attempt.stageId || !Array.isArray(response.artifacts) || !response.artifacts.length
        || !Array.isArray(decision.readArtifactIds) || !decision.readArtifactIds.every(id => typeof id === "string" && prepared.readArtifactIds.includes(id))) continue;
      const bindingLines = prepared.prompt.split("\n").filter(line => line.startsWith("REQUEST_BINDING "));
      if (bindingLines.length !== 1) continue;
      const binding = rec(JSON.parse(bindingLines[0].slice("REQUEST_BINDING ".length)));
      if (binding.stageId !== attempt.stageId || binding.inputFingerprint !== attempt.inputFingerprint
        || !isDeepStrictEqual(binding.subject, attempt.subject)) continue;
      const accepted = response.artifacts.map(value => {
        const output = rec(value), id = `${attempt.stageId}:${output.kind}`, artifact = byId.get(id);
        if (!artifact || artifact.stageId !== attempt.stageId || !["externally_supplied", "simulated_api"].includes(artifact.author)
          || artifact.sha256 !== sha(canonical(artifact.content)) || !isDeepStrictEqual(artifact.content, output.content)) throw new Error("Accepted authority does not bind this response.");
        return id;
      });
      const manifest = readResearchPromptSection(prepared.prompt, "READ_MANIFEST");
      if (!Array.isArray(manifest)) continue;
      const reads = decision.readArtifactIds.map(id => {
        const artifact = byId.get(String(id)), matches = manifest.map(rec).filter(row => row.id === id);
        if (!artifact || matches.length !== 1 || matches[0].sha256 !== artifact.sha256
          || !["complete_json", "complete_json_losslessly_encoded", "complete_text_and_metadata_raw_bytes_identity_described_not_visually_read", "complete_source_text_and_extraction_metadata_not_pdf_pixels"].includes(String(matches[0].representation))
          || artifact.sha256 !== sha(canonical(artifact.content))) throw new Error("Historical read identity is incomplete or changed.");
        return { id: artifact.id, sha256: artifact.sha256 };
      });
      if (new Set(reads.map(item => item.id)).size !== reads.length) continue;
      history.push({ attemptId: attempt.id, stageId: attempt.stageId, promptSha256: prepared.promptSha256,
        responseSha256: attempt.responseSha256!, acceptedArtifactIds: accepted, readArtifacts: reads });
    } catch { /* Missing/corrupt history disables archive omission; it never grants reading coverage. */ }
  }
  return history;
}

export function scientificReferences(node: unknown, visit: (id: string) => void, reference = false): void {
  if (reference && typeof node === "string") { visit(node); return; }
  if (Array.isArray(node)) { node.forEach(value => scientificReferences(value, visit, reference)); return; }
  if (node && typeof node === "object") for (const [key, value] of Object.entries(node)) {
    if (!V4_PROVENANCE_ONLY_FIELDS.has(key)) scientificReferences(value, visit, V4_SCIENTIFIC_REFERENCE_FIELDS.has(key));
  }
}

/** Only the new Programming Plan field is a source citation; other artifactId metadata stays identity-only. */
export function programmingSourceReferences(artifact: V4Artifact, visit: (id: string) => void): void {
  if (artifact.kind !== "programming_plan" || artifact.stageId !== "programming_plan") return;
  const algorithms = artifact.content.algorithms;
  if (!Array.isArray(algorithms)) return;
  for (const algorithm of algorithms) {
    const bindings = rec(algorithm).sourceBindings;
    if (Array.isArray(bindings)) for (const binding of bindings)
      if (typeof rec(binding).artifactId === "string") visit(String(rec(binding).artifactId));
  }
}

export const LITERATURE_IDENTITY_REASON = "full_text_literature_identity_only_by_context_economy_policy_not_read_in_this_request";
export const RECEIPT_IDENTITY_REASON = "full_text_retrieval_receipt_outside_requesting_stage_identity_only_not_read_in_this_request";
export const SEARCH_RECORD_IDENTITY_REASON = "literature_search_receipt_or_raw_response_outside_requesting_stage_identity_only_not_read_in_this_request";
export const EXECUTION_RECEIPT_IDENTITY_REASON = "execution_receipt_raw_program_outputs_identity_only_at_final_report_assessed_in_accepted_execution_review_and_synthesis_records";
export interface ResearchContextIdentityEntry { reason: string; citedBy: string[] }
export interface ResearchContextSelection { artifacts: V4Artifact[]; archived: Map<string, V4ContextReadingHistory>;
  /** Creation-bound context economy: complete immutable artifacts listed by identity at this stage, never read or restored by citation here. */
  identityOnly: Map<string, ResearchContextIdentityEntry> }

/** Complete current scientific closure; only previously read successful engine metadata outside it may become explicit unread archive. */
export function selectResearchContext(request: V4ProviderRequest): ResearchContextSelection {
  const artifacts = request.artifacts, byId = new Map(artifacts.map(artifact => [artifact.id, artifact]));
  if (byId.size !== artifacts.length) throw new V4ResultValidationError(["Complete context has duplicate artifact identities."]);
  const limitedFinal = request.stageId === "final_report" && !!request.forwardRuntimePolicy && !!request.forwardCompletion;
  const completionInventory = (artifact: V4Artifact): boolean => limitedFinal
    && artifact.id === "final_report:workflow_completion_record" && artifact.stageId === "final_report"
    && artifact.kind === "workflow_completion_record" && artifact.author === "local_mechanical"
    && artifact.content.schemaVersion === "v4-limited-final-report-v1" && artifact.content.deliveryMode === "local_factual_fallback"
    && artifact.content.scientificAcceptance === false && artifact.content.publicationReady === false;
  const kinds = researchRequiredInputKinds(request);
  for (const kind of kinds) if (!limitedFinal && !artifacts.some(artifact => artifact.kind === kind))
    throw new V4ResultValidationError([`Complete accepted ${kind} is required; no substituted summary or fabricated input is allowed.`]);

  const priorReads = new Map<string, V4ContextReadingHistory>();
  for (const entry of request.contextReadingHistory ?? []) {
    if (!entry.acceptedArtifactIds.length || !entry.acceptedArtifactIds.every(id => byId.get(id)?.stageId === entry.stageId)
      || !/^[a-f0-9]{64}$/.test(entry.promptSha256) || !/^[a-f0-9]{64}$/.test(entry.responseSha256)) continue;
    for (const read of entry.readArtifacts) if (byId.get(read.id)?.sha256 === read.sha256) priorReads.set(read.id, entry);
  }
  // Receipt validation proves complete successful retrieval, never relevance or novelty. Unknown/failure/operator records stay supplied.
  const completedRoots = admittedLiveLiteratureReceipts(artifacts);
  // Context economy (creation-bound): full-text literature admitted before Data Need Check is identity-listed at the
  // data, derivation and computation stages unless the accepted Data Contract names it as an input source; full-text
  // retrieval root receipts are read only at their requesting stage. Historical sessions keep the complete closure.
  const economy = hasContextEconomyPolicy(request), economyVersion = contextEconomyVersion(request);
  const identityAccessLevels: readonly string[] = economyVersion >= 2 ? CONTEXT_ECONOMY_POLICY.identityOnlyLiteratureAccessLevels : ["full_text"];
  const contract = byId.get("data_contract:data_contract");
  // The Data supply representation has its own explicit policy; provider capacity admission is unrelated.
  // Only exact validated descriptors can replace their own complete originals in ordinary context.
  const supplyResources = hasDataSupplyPolicy(request) ? validatedDataSupplyResources(artifacts) : [];
  const supplyOriginalIds = new Set(supplyResources.flatMap(resource => [resource.record.resourceBinding.rootArtifactId,
    String(resource.record.resourceBinding.sourceArtifactId)]));
  const supplyIdentityOnly = (artifact: V4Artifact) => supplyOriginalIds.has(artifact.id);
  const contracted = new Set((Array.isArray(contract?.content.requirements) ? contract.content.requirements : []).map(row => String(rec(row).sourceIdentity)));
  const literatureIdentityOnly = (artifact: V4Artifact): boolean => {
    if (!economy || !IDENTITY_ONLY_LITERATURE_STAGES.includes(request.stageId) || artifact.kind !== "external_evidence" || artifact.author !== "local_mechanical"
      || !["engine_observed", "operator_supplied"].includes(String(artifact.content.admission))
      || V4_STAGE_IDS.indexOf(artifact.stageId) >= V4_STAGE_IDS.indexOf(CONTEXT_ECONOMY_POLICY.identityOnlyLiteratureAdmittedBeforeStageId)) return false;
    const record = rec(artifact.content.record);
    if (record.category !== "literature_document" || !identityAccessLevels.includes(String(record.accessLevel))) return false;
    const arxivId = typeof record.arxivId === "string" ? record.arxivId : undefined, doi = typeof record.doi === "string" ? record.doi : undefined;
    return ![artifact.id, record.sourceIdentity, record.rawSha256, record.sourceUrl, arxivId, arxivId && `arXiv:${arxivId}`, arxivId && `https://arxiv.org/abs/${arxivId}`, doi, doi && `https://doi.org/${doi}`]
      .some(value => typeof value === "string" && contracted.has(value));
  };
  // v2: literature-search root receipts and raw per-query responses are read only at their requesting stage and at
  // Novelty Context Check (search coverage); elsewhere their identity rows suffice, the abstracts carry the content.
  const searchRecordIdentityOnly = (artifact: V4Artifact): boolean => {
    if (economyVersion < 2 || !CONTEXT_ECONOMY_POLICY.identityOnlyLiteratureSearchRecordsOutsideStage || artifact.stageId === request.stageId
      || request.stageId === "novelty_context_check" || artifact.kind !== "external_evidence" || artifact.author !== "local_mechanical"
      || artifact.content.admission !== "engine_observed") return false;
    const record = rec(artifact.content.record);
    if (record.category === "literature_search") return true;
    if (record.schemaVersion !== "v4-workspace-tool-receipt-v1") return false;
    const result = rec(record.retrievalResult ?? record.rejectedRetrievalResult);
    return String(rec(result.receipt).schemaVersion).startsWith("v4-live-literature-receipt-");
  };
  const receiptIdentityOnly = (artifact: V4Artifact): boolean => {
    if (!economy || !CONTEXT_ECONOMY_POLICY.downstreamFullTextReceiptIdentityOnly || artifact.stageId === request.stageId || artifact.kind !== "external_evidence"
      || artifact.author !== "local_mechanical" || artifact.content.admission !== "engine_observed") return false;
    const record = rec(artifact.content.record);
    if (record.schemaVersion !== "v4-workspace-tool-receipt-v1") return false;
    const result = rec(record.retrievalResult ?? record.rejectedRetrievalResult);
    return String(rec(result.receipt).schemaVersion).startsWith("v4-live-full-text-receipt-");
  };
  // v3: at Final Report the raw program outputs are not reread; the accepted Program Execution, Computation Review and
  // Evidence Synthesis records carry their assessment. An oversize output therefore cannot block the report itself.
  const executionReceiptIdentityOnly = (artifact: V4Artifact): boolean => {
    if (economyVersion < 3 || !CONTEXT_ECONOMY_POLICY.executionReceiptIdentityOnlyAtFinalReport || request.stageId !== "final_report"
      || artifact.kind !== "external_evidence" || artifact.author !== "local_mechanical" || artifact.content.admission !== "engine_observed") return false;
    return String(rec(artifact.content.record).schemaVersion).startsWith("v4-execution-receipt-");
  };
  const archiveEligible = (artifact: V4Artifact): boolean => {
    if (artifact.kind !== "external_evidence" || artifact.author !== "local_mechanical" || artifact.content.admission !== "engine_observed"
      || artifact.stageId === request.stageId || !priorReads.has(artifact.id)) return false;
    const record = rec(artifact.content.record);
    if (completedRoots.some(root => root.id === artifact.id)) return true;
    return record.schemaVersion === "v4-program-evidence-record-v1" && ["metadata", "abstract"].includes(String(record.accessLevel))
      && completedRoots.some(root => {
        const parent = rec(root.content.record);
        if (parent.workspaceToolBinding) return isDeepStrictEqual(parent.workspaceToolBinding, record.workspaceToolBinding);
        const receipt = rec(parent.receipt), binding = rec(record.receiptBinding);
        return typeof receipt.planSha256 === "string" && receipt.planSha256 === binding.planSha256
          && receipt.sourceScopeSha256 === binding.sourceScopeSha256;
      });
  };
  // A recorded adverse stage result is still evidence, never an implicit pass.
  // Keep its complete downgrade record and authoritative output so transitive
  // references remain readable even when a later stage does not require its kind.
  const adverseStages = new Set(request.forwardRuntimePolicy
    ? artifacts.filter(artifact => artifact.kind === "workflow_downgrade").map(artifact => artifact.stageId) : []);
  // Existing optional authorities join the ordinary complete scientific closure;
  // never claim a missing Data-Need or plan was read merely to enable a skip.
  const calculationCommitmentKinds = calculationNoveltyDeferralEnabled(request)
    ? ["data_need_check", "derivation_plan"] : [];
  const sourceAssessmentAuthorities = hasSourceAssessmentPolicy(request) && request.stageId === "programming_plan"
    && artifacts.some(artifact => artifact.kind === "source_formula_ledger" && artifact.content.schemaVersion === "v4-source-assessment-v1")
    ? ["source_formula_ledger", "derivation_plan", "derivation_execution", "derivation_review"] : [];
  const selected = new Set(artifacts.filter(artifact => kinds.includes(artifact.kind)
    || calculationCommitmentKinds.includes(artifact.kind)
    || sourceAssessmentAuthorities.includes(artifact.kind)
    || ["derivation_initial_review", "derivation_revision_candidate", "reviewed_derivation", "derivation_accepted_version"].includes(artifact.kind)
    || ["program_amendment_initial_assessment", "program_amendment_candidate", "program_amendment_accepted_version", "program_amendment_execution_record"].includes(artifact.kind)
    || artifact.kind === "linked_continuation_record" || artifact.kind === "forked_checkpoint_record"
    || ["supplement_history_record", "supplement_history_manifest", "supplement_history_reading_note", "parent_primary_reuse_manifest"].includes(artifact.kind)
    || completionInventory(artifact)
    || limitedFinal && request.subject.kind === "source_scope" && artifact.id === request.subject.artifactId
    || adverseStages.has(artifact.stageId) && (artifact.kind === "workflow_downgrade"
      || ["externally_supplied", "simulated_api"].includes(artifact.author))
    || artifact.author !== "user_seed" && artifact.id === request.subject.artifactId
    || artifact.kind === "external_evidence" && !isFullTextLibrary(artifact) && !supplyIdentityOnly(artifact) && !archiveEligible(artifact) && !literatureIdentityOnly(artifact) && !receiptIdentityOnly(artifact) && !searchRecordIdentityOnly(artifact) && !executionReceiptIdentityOnly(artifact)
    || artifact.kind === FULL_TEXT_READING_KIND || artifact.kind.endsWith("_review")
    || Array.isArray(artifact.content.scopeChanges) && artifact.content.scopeChanges.length > 0).map(artifact => artifact.id));
  // Novelty's searchCoverage judgment requires an actually read, complete root
  // receipt. Prior-reading history alone cannot satisfy it, even for zero hits.
  // Keep verified roots here without disabling unrelated metadata archival or
  // turning receipt validity into scientific novelty/eligibility.
  if (request.stageId === "novelty_context_check") completedRoots.forEach(root => selected.add(root.id));
  // Execution outcomes cannot establish compliance with their own pre-result
  // plan. A fresh reviewer (and downstream consumers) needs the complete frozen
  // methods, output IDs, thresholds and refinement schedule even when the author
  // did not repeat their artifact IDs inside the output content. Keep the exact
  // original authorities, not a code comment, hash or reconstructed plan summary.
  if (["program_execution", "computation_review", "evidence_synthesis", "manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"].includes(request.stageId))
    artifacts.filter(artifact => ["calculation_need_check", "programming_plan", "computation_review", "program_execution", "program_data_preparation"].includes(artifact.kind)).forEach(artifact => selected.add(artifact.id));

  const identityOnly = new Map<string, ResearchContextIdentityEntry>();
  for (const artifact of artifacts) if (!selected.has(artifact.id)) {
    if (supplyIdentityOnly(artifact)) identityOnly.set(artifact.id, { reason: "Complete immutable original retained behind its verified Data supply descriptor; not supplied or read in this ordinary request. Full-text reading uses the complete original files and separately bound notes.", citedBy: [] });
    else if (literatureIdentityOnly(artifact)) identityOnly.set(artifact.id, { reason: LITERATURE_IDENTITY_REASON, citedBy: [] });
    else if (receiptIdentityOnly(artifact)) identityOnly.set(artifact.id, { reason: RECEIPT_IDENTITY_REASON, citedBy: [] });
    else if (searchRecordIdentityOnly(artifact)) identityOnly.set(artifact.id, { reason: SEARCH_RECORD_IDENTITY_REASON, citedBy: [] });
    else if (executionReceiptIdentityOnly(artifact)) identityOnly.set(artifact.id, { reason: EXECUTION_RECEIPT_IDENTITY_REASON, citedBy: [] });
  }
  // A reading note is usable only together with its complete exact resource descriptor, even though its binding is provenance-only.
  const notes = validatedReadingNotes(artifacts);
  for (const artifact of artifacts.filter(item => item.kind === FULL_TEXT_READING_KIND)) {
    const bindings = notes.filter(note => note.artifact.id === artifact.id);
    if (!bindings.length) throw new V4ResultValidationError([`Complete reading note ${artifact.id} has no valid immutable resource coverage.`]);
    bindings.forEach(binding => selected.add(binding.resource.artifact.id));
  }
  // Eligibility alone never omits evidence. Every current scientific citation,
  // including transitive and adverse-review references, restores its complete
  // target here. Inactive historical citations do not enlarge this closure.
  for (const id of selected) {
    const artifact = byId.get(id)!;
    // The exact engine completion record lists identities of all preserved history,
    // not scientific citations or evidence that those original bytes were reread.
    if (artifact.author === "user_seed" || completionInventory(artifact)) continue;
    const includeReference = (reference: string) => {
      const target = byId.get(reference);
      if (!target) throw new V4ResultValidationError([`Complete evidence closure is missing referenced artifact ${reference} from ${id}; no partial request was prepared.`]);
      if (isFullTextLibrary(target)) throw new V4ResultValidationError([`Artifact ${id} directly requires the original full-text library ${reference}; an unread archive cannot silently replace that scientific input.`]);
      // Identity-only literature is not restored by a citation at these stages; the citing authority is recorded on its identity row.
      const identity = identityOnly.get(reference);
      if (identity) { if (!identity.citedBy.includes(id)) identity.citedBy.push(id); return; }
      selected.add(reference);
    };
    scientificReferences(sourceAssessmentReferenceView(artifact, hasSourceAssessmentPolicy(request)), includeReference);
    if (hasEvidenceIntegrityPolicy(request)) programmingSourceReferences(artifact, includeReference);
  }
  const archived = new Map(artifacts.filter(artifact => !selected.has(artifact.id) && !identityOnly.has(artifact.id) && archiveEligible(artifact)).map(artifact => [artifact.id, priorReads.get(artifact.id)!]));
  // Resource availability and prior reading are never inferred from historical metadata selection.
  for (const artifact of artifacts.filter(isFullTextResourceArtifact)) if (!selected.has(artifact.id)) selected.add(artifact.id);
  return { artifacts: artifacts.filter(artifact => selected.has(artifact.id)), archived, identityOnly };
}
