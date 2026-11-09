import { createHash } from "node:crypto";
import { buildSourceBundleFromSingleText, buildSourceBundlePromptChunks } from "../utils/sourceBundle.js";
import { extractSourceFormulaLedgerDisplayEnvironments, buildSourceFormulaLedgerInlineMathCandidateTemplate } from "../services/sourceFormulaLedgerFidelity.js";
import { readSourcePackageSeed } from "./sourcePackage.js";
import { supportingInputDependencies } from "./sourceAcquisition.js";
import { materializeProvidedSourceStage, prepareProvidedSourceStage, validateProvidedSourceStage, type ProvidedSourceStageContext } from "./providedSourceProtocol.js";
import { V4ResultValidationError } from "./contract.js";
import type { V4ProviderRequest, V4StageResult } from "./types.js";
import { hasSourceAssessmentPolicy } from "./sourceAssessmentPolicy.js";
import { prepareSourceAssessment, validateSourceAssessment } from "./sourceAssessmentProtocol.js";

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const stages = ["reference_intake", "source_resolution_digest", "source_formula_ledger"];

/** Exact original representations, not a rewritten or expanded TeX document. No source path is read. */
export function manualSourceContext(request: V4ProviderRequest): ProvidedSourceStageContext {
  if (!stages.includes(request.stageId)) throw new V4ResultValidationError(["Manual Source preparation is only available at the three declared Source stages."]);
  const seeds = request.artifacts.filter(item => item.author === "user_seed");
  if (seeds.length !== 1) throw new V4ResultValidationError(["A single immutable Source package is required."]);
  const seed = readSourcePackageSeed(seeds[0].content);
  const files = seed.files.filter(file => file.role === "source");
  if (!files.length || files.some(file => !file.text.trim() || file.extraction.status !== "extracted"))
    throw new V4ResultValidationError(["Every declared primary source needs extracted text; empty/image-only sources cannot be silently omitted."]);
  const exactTex = files.every(file => file.mediaType === "application/x-tex");
  if (!exactTex && files.some(file => file.mediaType === "application/x-tex"))
    throw new V4ResultValidationError(["Mixed TeX and non-TeX primary representations cannot silently discard original TeX formula templates. Declare a consistent primary Source package; a comparison PDF may be uploaded as literature/supporting evidence."]);
  const supportingDependencies = supportingInputDependencies(seed.files);
  if (supportingDependencies.length) throw new V4ResultValidationError(supportingDependencies);
  const chunks = files.flatMap((file, index) => {
    const bundle = buildSourceBundleFromSingleText(file.text, file.fileName, { promptPolicyVersion: "v2" });
    const parts = buildSourceBundlePromptChunks(bundle, file.fileName, 12 * 1024)
      .map(chunk => ({ ...chunk, id: `document_${String(index + 1).padStart(3, "0")}_${chunk.id}` }));
    if (parts.map(chunk => chunk.parts.map(part => part.content).join("")).join("") !== file.text)
      throw new V4ResultValidationError([`Source chunks changed original characters in ${file.fileName}; nothing was truncated.`]);
    if (exactTex) {
      const whole = extractSourceFormulaLedgerDisplayEnvironments(file.text).map(item => item.body);
      const split = parts.flatMap(chunk => extractSourceFormulaLedgerDisplayEnvironments(chunk.text).map(item => item.body));
      if (JSON.stringify(whole) !== JSON.stringify(split)) throw new V4ResultValidationError([`A complete display environment crosses an unsupported source split in ${file.fileName}.`]);
    }
    return parts;
  });
  const displayTemplate = exactTex ? chunks.flatMap(chunk => extractSourceFormulaLedgerDisplayEnvironments(chunk.text).map((display, index) => {
    const templateId = `${chunk.id}__display_${String(index + 1).padStart(4, "0")}`;
    return { templateId, suggestedId: templateId, sourceChunkId: chunk.id, displayIndexInChunk: index + 1,
      environmentKind: display.kind, sourceExactTex: display.body };
  })) : [];
  const inlineCandidates = exactTex ? buildSourceFormulaLedgerInlineMathCandidateTemplate(chunks) : [];
  if (exactTex) {
    const wholeChunks = files.flatMap((file, index) => {
      const bundle = buildSourceBundleFromSingleText(file.text, file.fileName, { promptPolicyVersion: "v2" });
      return buildSourceBundlePromptChunks(bundle, file.fileName, Math.max(12 * 1024, file.text.length * 4 + 4096))
        .map(chunk => ({ ...chunk, id: `whole_${index}_${chunk.id}` }));
    });
    const wholeInline = buildSourceFormulaLedgerInlineMathCandidateTemplate(wholeChunks).map(item => item.sourceExactTex);
    if (JSON.stringify(wholeInline) !== JSON.stringify(inlineCandidates.map(item => item.sourceExactTex)))
      throw new V4ResultValidationError(["Source chunking would lose or duplicate an inline occurrence; source preparation stopped without a model reservation."]);
  }
  const index = stages.indexOf(request.stageId);
  const inputs = request.artifacts.filter(item => item.author === "user_seed" || item.kind === "external_evidence" || stages.indexOf(item.stageId) >= 0
    && stages.indexOf(item.stageId) < index && item.kind === item.stageId);
  for (const stage of stages.slice(0, index)) if (inputs.filter(item => item.kind === stage).length !== 1)
    throw new V4ResultValidationError([`Exactly one accepted ${stage} is needed; no source authority fallback is allowed.`]);
  const sourceReceipt = {
    schemaVersion: "v4-manual-source-receipt-v1", sourceScopeSha256: seed.sourceScopeSha256,
    inputArtifactId: seeds[0].id, inputArtifactSha256: seeds[0].sha256, mainSourcePath: seed.mainSourcePath,
    representation: exactTex ? "original_tex_files_not_expanded" : "extracted_text_not_original_tex",
    externalFetchPerformed: false, visualInspectionPerformed: false,
    ...(seed.files.some(file => file.role === "supporting") ? {
      externalFetchScope: "this_local_source_preparation_only",
      supportingFilePolicy: "inventory_only_not_read_or_admitted_scientific_evidence",
    } : {}),
    sourceTextFileNames: files.map(file => file.fileName),
    inventoryOnlyNotRead: seed.files.filter(file => file.role !== "source").map(file => ({ fileName: file.fileName, role: file.role, rawSha256: file.rawSha256, textSha256: file.textSha256 })),
    files: seed.files.map(({ contentBase64: _raw, text: _text, ...metadata }) => { void _raw; void _text; return metadata; }),
    chunks: chunks.map(chunk => ({ id: chunk.id, textSha256: sha(chunk.text), parts: chunk.parts.map(part => ({
      path: part.path, startLine: part.startLine, endLine: part.endLine, fileSha256: part.fileSha256, partSha256: part.partSha256,
    })) })),
    limitations: ["Exact uploaded files are preserved; TeX macros/dependencies were not executed or expanded. PDF extraction is not visual/equation verification.",
      "Only primary Source text is supplied in these chunks. Non-primary files listed as inventoryOnlyNotRead are not read text or admitted external evidence; use the separate evidence upload route for downstream reading."],
  };
  return { seed: { source: { rawSha256: seed.sourceScopeSha256 }, retrievalReceipt: seed.retrievalReceipt },
    sourceReceipt, chunks, exactTex, displayTemplate, inlineCandidates, inputs };
}

export function prepareManualSource(request: V4ProviderRequest) {
  if (hasSourceAssessmentPolicy(request) && request.stageId !== "reference_intake") return prepareSourceAssessment(request, manualSourceContext(request));
  return prepareProvidedSourceStage(request, manualSourceContext(request));
}
export function materializeManualSource(result: V4StageResult, request: V4ProviderRequest) {
  if (hasSourceAssessmentPolicy(request) && request.stageId !== "reference_intake") return structuredClone(result);
  return materializeProvidedSourceStage(result, request, manualSourceContext(request));
}
export function validateManualSource(result: V4StageResult, request: V4ProviderRequest) {
  if (hasSourceAssessmentPolicy(request) && request.stageId !== "reference_intake") return validateSourceAssessment(result, request, manualSourceContext(request));
  return validateProvidedSourceStage(result, request, manualSourceContext(request));
}
export function intakeManualSource(request: V4ProviderRequest): V4StageResult {
  if (request.stageId !== "reference_intake") throw new V4ResultValidationError(["Mechanical Source intake cannot author another stage."]);
  const context = manualSourceContext(request);
  return { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: request.stageId, disposition: "advance",
    artifacts: [{ kind: "reference_intake", content: { schemaVersion: "v4-manual-source-intake-v1",
      sourceReceipt: context.sourceReceipt, retrievalReceipt: context.seed.retrievalReceipt,
      providerCalls: 0, scientificInterpretation: "not_performed" } }],
    decision: { summary: "Registered exact uploaded representations and mechanical extraction boundaries; no science or network decision was made.",
      evidenceIds: context.inputs.map(item => item.id), readArtifactIds: context.inputs.map(item => item.id), unresolvedIssues: [], blockingIssues: [],
      reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
}
