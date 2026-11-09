import { decodeTexCatalog, maskTexSpans, scanTexDisplays, inlineMathMatches, type TexDisplayCatalog } from "../utils/texDisplay.js";

type JsonRecord = Record<string, unknown>;

export interface SourceFormulaLedgerDisplayEnvironment {
  kind: string;
  body: string;
}

export interface SourceFormulaLedgerExactDisplayTemplateRow {
  /** Stable engine-owned lookup key. Older callers may omit it and use suggestedId. */
  templateId?: string;
  suggestedId: string;
  sourceChunkId: string;
  displayIndexInChunk: number;
  environmentKind: string;
  sourceExactTex: string;
}

export interface SourceFormulaLedgerInlineMathCandidate {
  templateId: string;
  sourceChunkId: string;
  inlineIndexInChunk: number;
  delimiterKind: "inline-parentheses" | "inline-dollar";
  sourcePartPath: string;
  sourceStartOffset: number;
  sourceEndOffset: number;
  sourceExactTex: string;
  contextBefore: string;
  contextAfter: string;
}

export interface SourceFormulaLedgerSourceChunk {
  id: string;
  text: string;
}

export type SourceFormulaLedgerExecutableStatus =
  | "executable"
  | "partial"
  | "formula_family"
  | "unreadable";

/**
 * Contract definitions supplied to prompt builders and downstream readers.
 * `executable` is deliberately strict: a printed expression with any declared
 * missing requirement is not effectively executable even when the model used
 * that optimistic label.
 */
export const SOURCE_FORMULA_LEDGER_EXECUTABLE_STATUS_DEFINITIONS = Object.freeze({
  executable:
    "The printed relation and every source-declared input, convention, boundary/normalization condition, and numerical requirement needed for its stated use are available, with no declared missing item.",
  partial:
    "A source-faithful relation is present, but at least one required input, convention, boundary/normalization condition, numerical detail, or contradiction remains unresolved.",
  formula_family:
    "The source specifies a non-closed computational family: for example a proportionality/asymptotic relation, implicit relation, recurrence, unevaluated integral kernel, tabulated or fitted function, or learned mapping that still needs a separate implementation choice.",
  unreadable:
    "The source expression cannot be transcribed reliably from the reviewed material.",
} satisfies Record<SourceFormulaLedgerExecutableStatus, string>);

export interface SourceFormulaLedgerMaterializationOptions {
  exactDisplayTemplate?: readonly SourceFormulaLedgerExactDisplayTemplateRow[];
  inlineMathCandidates?: readonly SourceFormulaLedgerInlineMathCandidate[];
}

export interface SourceFormulaLedgerMaterializationResult {
  artifactJson?: JsonRecord;
  issues: string[];
}

const DISPLAY_ENGINE_FIELDS = new Set([
  "templateId",
  "id",
  "sourceChunkId",
  "displayIndexInChunk",
  "environmentKind",
  "sourceExactTex",
]);

const INLINE_ENGINE_FIELDS = new Set([
  "templateId",
  "id",
  "sourceChunkId",
  "inlineIndexInChunk",
  "delimiterKind",
  "sourcePartPath",
  "sourceStartOffset",
  "sourceEndOffset",
  "sourceExactTex",
]);

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : undefined;
}

function compact(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function cloneRecordWithoutFields(record: JsonRecord, fields: ReadonlySet<string>): JsonRecord {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !fields.has(key)));
}

function exactDisplayTemplateId(row: SourceFormulaLedgerExactDisplayTemplateRow): string {
  return compact(row.templateId) || row.suggestedId;
}

export function deriveSourceFormulaLedgerEffectiveExecutableStatus(
  declaredStatus: unknown,
  missingItems: unknown,
): string {
  const declared = compact(declaredStatus);
  const hasMissingItems = Array.isArray(missingItems) && missingItems.length > 0;
  return declared === "executable" && hasMissingItems ? "partial" : declared;
}

function materializeEffectiveExecutableStatus(record: JsonRecord): JsonRecord {
  return {
    ...record,
    effectiveExecutableStatus: deriveSourceFormulaLedgerEffectiveExecutableStatus(
      record.executableStatus,
      record.missingItems,
    ),
  };
}

function materializeDisplayAnnotations(
  equationValues: unknown[],
  template: readonly SourceFormulaLedgerExactDisplayTemplateRow[],
  issues: string[],
): unknown[] {
  const equationRecords = equationValues.map(asRecord);
  const annotationMode = equationRecords.some((record) => compact(record?.templateId));
  if (!annotationMode) {
    return equationValues.map((value) => {
      const record = asRecord(value);
      return record ? materializeEffectiveExecutableStatus({ ...record }) : value;
    });
  }

  const annotations = new Map<string, JsonRecord>();
  equationRecords.forEach((record, index) => {
    if (!record) {
      issues.push(`equations[${index}] must be an object.`);
      return;
    }
    const templateId = compact(record.templateId);
    if (!templateId) {
      issues.push(`equations[${index}].templateId is required when equation annotations use templateId.`);
      return;
    }
    if (annotations.has(templateId)) {
      issues.push(`equations[${index}].templateId repeats ${templateId}.`);
      return;
    }
    annotations.set(templateId, record);
  });

  const expectedIds = new Set(template.map(exactDisplayTemplateId));
  for (const templateId of annotations.keys()) {
    if (!expectedIds.has(templateId)) {
      issues.push(`equations templateId ${templateId} is not present in the engine display template.`);
    }
  }

  return template.map((row) => {
    const templateId = exactDisplayTemplateId(row);
    const annotation = annotations.get(templateId);
    if (!annotation) {
      issues.push(`equations is missing scientific annotation for engine templateId ${templateId}.`);
    }
    const scientificFields = annotation
      ? cloneRecordWithoutFields(annotation, DISPLAY_ENGINE_FIELDS)
      : {};
    return materializeEffectiveExecutableStatus({
      ...scientificFields,
      id: row.suggestedId,
      sourceChunkId: row.sourceChunkId,
      displayIndexInChunk: row.displayIndexInChunk,
      environmentKind: row.environmentKind,
      sourceExactTex: row.sourceExactTex,
      ...(scientificFields.sourceFaithfulExpression === undefined
        ? { sourceFaithfulExpression: "" }
        : {}),
    });
  });
}

function materializeInlineMathAnnotations(
  entryValues: unknown[],
  candidates: readonly SourceFormulaLedgerInlineMathCandidate[],
  issues: string[],
): unknown[] {
  const entryRecords = entryValues.map(asRecord);
  const annotationMode = entryRecords.some((record) => compact(record?.templateId));
  if (!annotationMode) {
    return entryValues.map((value) => {
      const record = asRecord(value);
      return record ? materializeEffectiveExecutableStatus({ ...record }) : value;
    });
  }

  const candidateById = new Map(candidates.map((candidate) => [candidate.templateId, candidate]));
  const selected = new Map<string, JsonRecord>();
  entryRecords.forEach((record, index) => {
    if (!record) {
      issues.push(`inlineMathEntries[${index}] must be an object.`);
      return;
    }
    const templateId = compact(record.templateId);
    if (!templateId) {
      issues.push(`inlineMathEntries[${index}].templateId is required in annotation mode.`);
      return;
    }
    if (!candidateById.has(templateId)) {
      issues.push(`inlineMathEntries[${index}].templateId ${templateId} is not an engine candidate.`);
      return;
    }
    if (selected.has(templateId)) {
      issues.push(`inlineMathEntries[${index}].templateId repeats ${templateId}.`);
      return;
    }
    selected.set(templateId, record);
  });

  return candidates.flatMap((candidate) => {
    const annotation = selected.get(candidate.templateId);
    if (!annotation) return [];
    const scientificFields = cloneRecordWithoutFields(annotation, INLINE_ENGINE_FIELDS);
    return [materializeEffectiveExecutableStatus({
      ...scientificFields,
      id: candidate.templateId,
      sourceChunkId: candidate.sourceChunkId,
      inlineIndexInChunk: candidate.inlineIndexInChunk,
      delimiterKind: candidate.delimiterKind,
      sourcePartPath: candidate.sourcePartPath,
      sourceStartOffset: candidate.sourceStartOffset,
      sourceEndOffset: candidate.sourceEndOffset,
      sourceExactTex: candidate.sourceExactTex,
    })];
  });
}

function cloneArrayValues(value: unknown): unknown[] {
  return Array.isArray(value)
    ? value.map((entry) => {
        const record = asRecord(entry);
        return record ? { ...record } : entry;
      })
    : [];
}

function recordValues(values: readonly unknown[]): JsonRecord[] {
  return values.flatMap((entry) => {
    const record = asRecord(entry);
    return record ? [record] : [];
  });
}

function materializeReverseProvenanceLinks(artifact: JsonRecord, issues: string[]): void {
  const parameterValues = Array.isArray(artifact.parametersAndQuantities)
    ? cloneArrayValues(artifact.parametersAndQuantities)
    : [];
  const statementValues = Array.isArray(artifact.statementsAndConstraints)
    ? cloneArrayValues(artifact.statementsAndConstraints)
    : [];
  const reportedTableValues = (Array.isArray(artifact.reportedTables)
    ? cloneArrayValues(artifact.reportedTables)
    : []).map((value) => {
    const table = asRecord(value);
    return table
      ? {
          ...table,
          columns: cloneArrayValues(table.columns),
          rows: cloneArrayValues(table.rows),
        }
      : value;
  });
  const parameters = recordValues(parameterValues);
  const statements = recordValues(statementValues);
  const reportedTables = recordValues(reportedTableValues);
  const reportedTableRows = reportedTables.flatMap((table) =>
    recordValues(Array.isArray(table.rows) ? table.rows : []));
  const targetRecords = new Map<string, JsonRecord>();
  for (const record of [...parameters, ...statements, ...reportedTableRows]) {
    const id = compact(record.id);
    if (id && !targetRecords.has(id)) targetRecords.set(id, record);
  }
  const reverseLinks = new Map<string, string[]>();
  const provenanceValues = Array.isArray(artifact.calibrationAndInferenceProvenance)
    ? cloneArrayValues(artifact.calibrationAndInferenceProvenance)
    : [];
  provenanceValues.forEach((value, provenanceIndex) => {
    const provenance = asRecord(value);
    if (!provenance) return;
    const provenanceId = compact(provenance.id);
    if (!provenanceId) return;
    for (const field of ["parameterIds", "dependentQuantityOrStatementIds"] as const) {
      const ids = Array.isArray(provenance[field])
        ? (provenance[field] as unknown[]).map(compact).filter(Boolean)
        : [];
      ids.forEach((targetId, targetIndex) => {
        if (!targetRecords.has(targetId)) {
          issues.push(
            `calibrationAndInferenceProvenance[${provenanceIndex}].${field}[${targetIndex}] references unknown id ${targetId}.`,
          );
          return;
        }
        const links = reverseLinks.get(targetId) ?? [];
        if (!links.includes(provenanceId)) links.push(provenanceId);
        reverseLinks.set(targetId, links);
      });
    }
  });
  for (const record of targetRecords.values()) {
    record.provenanceIds = reverseLinks.get(compact(record.id)) ?? [];
  }
  if (Array.isArray(artifact.parametersAndQuantities)) {
    artifact.parametersAndQuantities = parameterValues;
  }
  if (Array.isArray(artifact.statementsAndConstraints)) {
    artifact.statementsAndConstraints = statementValues;
  }
  if (Array.isArray(artifact.reportedTables)) artifact.reportedTables = reportedTableValues;
  if (Array.isArray(artifact.calibrationAndInferenceProvenance)) {
    artifact.calibrationAndInferenceProvenance = provenanceValues;
  }
}

/**
 * Convert the small API-authored annotation surface into canonical Ledger JSON.
 * Exact source transport, reverse provenance links, and conservative effective
 * executability are engine-owned. Existing complete canonical rows remain valid.
 */
export function materializeSourceFormulaLedgerArtifactJson(
  value: unknown,
  options: SourceFormulaLedgerMaterializationOptions = {},
): SourceFormulaLedgerMaterializationResult {
  const source = asRecord(value);
  if (!source) {
    return {
      issues: ["Source Formula Ledger materialization requires an artifactJson object."],
    };
  }
  const issues: string[] = [];
  const artifact: JsonRecord = { ...source };
  const equations = Array.isArray(source.equations) ? source.equations : [];
  if (options.exactDisplayTemplate) {
    if (!Array.isArray(source.equations) && options.exactDisplayTemplate.length) {
      issues.push("equations must be an array of scientific annotations keyed by templateId.");
    }
    artifact.equations = materializeDisplayAnnotations(
      equations,
      options.exactDisplayTemplate,
      issues,
    );
  } else if (Array.isArray(source.equations)) {
    artifact.equations = equations.map((value) => {
      const record = asRecord(value);
      return record ? materializeEffectiveExecutableStatus({ ...record }) : value;
    });
  }

  if (source.inlineMathEntries !== undefined || options.inlineMathCandidates?.length) {
    const inlineValues = Array.isArray(source.inlineMathEntries) ? source.inlineMathEntries : [];
    artifact.inlineMathEntries = options.inlineMathCandidates
      ? materializeInlineMathAnnotations(inlineValues, options.inlineMathCandidates, issues)
      : inlineValues.map((value) => {
          const record = asRecord(value);
          return record ? materializeEffectiveExecutableStatus({ ...record }) : value;
        });
  }
  materializeReverseProvenanceLinks(artifact, issues);
  return { artifactJson: artifact, issues: Array.from(new Set(issues)) };
}

/** Normalize transport line endings and insignificant whitespace outside the display body only. */
export function normalizeSourceFormulaLedgerDisplayBody(value: string): string {
  return value.replace(/\r\n?/g, "\n").trim();
}

/**
 * Bind every mechanically extracted display-template field to the accepted ledger row.
 * Scientific role, symbols, executability and missing-item judgments remain API-authored.
 */
export function validateSourceFormulaLedgerExactDisplayTemplate(
  artifactJson: unknown,
  template: readonly SourceFormulaLedgerExactDisplayTemplateRow[],
): string[] {
  const artifact = asRecord(artifactJson);
  if (!artifact) return ["Source Formula Ledger template validation requires artifactJson to be an object."];
  const equations = Array.isArray(artifact.equations) ? artifact.equations : [];
  const issues: string[] = [];
  if (equations.length !== template.length) {
    issues.push(
      `equations[] count must equal the engine-extracted exact display template: received ${equations.length} row(s) for ${template.length} template row(s).`,
    );
  }
  const limit = Math.max(equations.length, template.length);
  for (let index = 0; index < limit; index += 1) {
    const equation = asRecord(equations[index]);
    const expected = template[index];
    if (!expected) {
      issues.push(`equations[${index}] has no engine-extracted display-template row.`);
      continue;
    }
    if (!equation) {
      issues.push(`equations[${index}] is missing or is not an object for template row ${expected.suggestedId}.`);
      continue;
    }
    const comparisons: Array<[string, unknown, unknown]> = [
      ["id", equation.id, expected.suggestedId],
      ["sourceChunkId", equation.sourceChunkId, expected.sourceChunkId],
      ["displayIndexInChunk", equation.displayIndexInChunk, expected.displayIndexInChunk],
      ["environmentKind", equation.environmentKind, expected.environmentKind],
      ["sourceExactTex", equation.sourceExactTex, expected.sourceExactTex],
    ];
    for (const [field, received, exact] of comparisons) {
      if (received !== exact) {
        issues.push(
          `equations[${index}].${field} must exactly equal engine template row ${expected.suggestedId}.`,
        );
      }
    }
  }
  return issues;
}

interface ResolvedTexPart {
  path: string;
  text: string;
  catalog?: TexDisplayCatalog;
}

function resolvedTexPartRecords(sourceChunkText: string): ResolvedTexPart[] {
  const parts: ResolvedTexPart[] = [];
  const marker = /BEGIN SOURCE FILE PART path="([^"]+)"[^\r\n]*\r?\n([\s\S]*?)\r?\nEND SOURCE FILE PART path="\1"/g;
  let sawSourcePartMarker = false;
  for (const match of sourceChunkText.matchAll(marker)) {
    sawSourcePartMarker = true;
    if (/\.(?:tex|ltx)$/i.test(match[1] ?? "")) {
      const text = match[2] ?? "";
      const encoded = / tex_display_catalog=([A-Za-z0-9_-]+)/.exec(match[0].split(/\r?\n/,1)[0]!);
      parts.push({ path: match[1] ?? "", text, ...(encoded ? {catalog:decodeTexCatalog(text,encoded[1]!)} : {}) });
    }
  }
  return sawSourcePartMarker
    ? parts
    : [{ path: "[inline source chunk]", text: sourceChunkText }];
}

function maskTexCommentsPreservingOffsets(value: string): string {
  // RegExp match.index and String.slice both use UTF-16 code-unit offsets. Use
  // split("") rather than code-point iteration so astral symbols in comments
  // cannot shift the body boundary in the original source.
  const characters = value.split("");
  for (let index = 0; index < characters.length; index += 1) {
    if (characters[index] !== "%") continue;
    let precedingBackslashes = 0;
    for (let offset = index - 1; offset >= 0 && characters[offset] === "\\"; offset -= 1) {
      precedingBackslashes += 1;
    }
    if (precedingBackslashes % 2 === 1) continue;
    while (
      index < characters.length &&
      characters[index] !== "\n" &&
      characters[index] !== "\r"
    ) {
      characters[index] = " ";
      index += 1;
    }
  }
  return characters.join("");
}

function inlineContext(value: string, start: number, end: number): Pick<
  SourceFormulaLedgerInlineMathCandidate,
  "contextBefore" | "contextAfter"
> {
  const contextRadius = 120;
  return {
    contextBefore: compact(value.slice(Math.max(0, start - contextRadius), start)),
    contextAfter: compact(value.slice(end, Math.min(value.length, end + contextRadius))),
  };
}

/**
 * Build a deterministic index of source-faithful inline TeX candidates. The API
 * only selects templateId values worth carrying into the canonical Ledger and
 * supplies their scientific role/status annotations; offsets and TeX stay local.
 * Offsets are UTF-16, zero-based, body-start inclusive and body-end exclusive
 * within sourcePartPath, matching JavaScript String.slice.
 */
export function extractSourceFormulaLedgerInlineMathCandidates(
  sourceChunkText: string,
  sourceChunkId: string,
): SourceFormulaLedgerInlineMathCandidate[] {
  const candidates: SourceFormulaLedgerInlineMathCandidate[] = [];
  for (const part of resolvedTexPartRecords(sourceChunkText)) {
    const commentMasked = maskTexCommentsPreservingOffsets(part.text);
    const catalog = part.catalog ?? scanTexDisplays(part.text);
    const displayMasked = maskTexSpans(commentMasked, [...catalog.displays, ...catalog.ignored]);
    for (const match of inlineMathMatches(displayMasked)) {
      const sourceExactTex = normalizeSourceFormulaLedgerDisplayBody(
        part.text.slice(match.bodyStart, match.bodyEnd),
      );
      if (!sourceExactTex) continue;
      const inlineIndexInChunk = candidates.length + 1;
      candidates.push({
        templateId: `${sourceChunkId}__inline_${String(inlineIndexInChunk).padStart(4, "0")}`,
        sourceChunkId,
        inlineIndexInChunk,
        delimiterKind: match.delimiterKind,
        sourcePartPath: part.path,
        sourceStartOffset: match.bodyStart,
        sourceEndOffset: match.bodyEnd,
        sourceExactTex,
        ...inlineContext(part.text, match.bodyStart, match.bodyEnd),
      });
    }
  }
  return candidates;
}

export function buildSourceFormulaLedgerInlineMathCandidateTemplate(
  chunks: readonly SourceFormulaLedgerSourceChunk[],
): SourceFormulaLedgerInlineMathCandidate[] {
  return chunks.flatMap((chunk) =>
    extractSourceFormulaLedgerInlineMathCandidates(chunk.text, chunk.id));
}

/** Prompt-side view of one display-template row: the join key plus the mechanical facts. */
export interface SourceFormulaLedgerExactDisplayPromptRow {
  templateId: string;
  environmentKind: string;
  sourceExactTex: string;
}

/**
 * Project the engine display template into what the model needs to annotate it. The join in
 * {@link materializeSourceFormulaLedgerArtifactJson} is keyed by templateId alone and copies
 * suggestedId/sourceChunkId/displayIndexInChunk from the engine-owned template row, so those
 * fields are never read back from the model and do not have to travel in the prompt.
 */
export function projectSourceFormulaLedgerExactDisplayTemplateForPrompt(
  template: readonly SourceFormulaLedgerExactDisplayTemplateRow[],
): SourceFormulaLedgerExactDisplayPromptRow[] {
  return template.map((row) => ({
    templateId: exactDisplayTemplateId(row),
    environmentKind: row.environmentKind,
    sourceExactTex: row.sourceExactTex,
  }));
}

/** Maximum characters of surrounding source text attached to a repeated inline candidate. */
export const SOURCE_FORMULA_LEDGER_INLINE_PROMPT_CONTEXT_CHARS = 40;

/** Prompt-side view of one inline candidate; context appears only for repeated bodies. */
export interface SourceFormulaLedgerInlineMathPromptCandidate {
  templateId: string;
  sourceExactTex: string;
  contextBefore?: string;
  contextAfter?: string;
}

/**
 * Group inline candidates under their source chunk id for the prompt. Every candidate keeps
 * its complete templateId (the only key the join reads); the chunk id is a group header, not
 * a field the model must echo. Candidates whose exact body repeats inside the same chunk get
 * bounded surrounding context so the model can tell the occurrences apart; unique bodies do
 * not. Group order and candidate order follow the engine index.
 */
export function groupSourceFormulaLedgerInlineMathCandidatesForPrompt(
  candidates: readonly SourceFormulaLedgerInlineMathCandidate[],
): Record<string, SourceFormulaLedgerInlineMathPromptCandidate[]> {
  const groups: Record<string, SourceFormulaLedgerInlineMathPromptCandidate[]> = {};
  const bodyCountByChunk = new Map<string, Map<string, number>>();
  for (const candidate of candidates) {
    const counts = bodyCountByChunk.get(candidate.sourceChunkId) ?? new Map<string, number>();
    counts.set(candidate.sourceExactTex, (counts.get(candidate.sourceExactTex) ?? 0) + 1);
    bodyCountByChunk.set(candidate.sourceChunkId, counts);
  }
  for (const candidate of candidates) {
    const repeated = (bodyCountByChunk.get(candidate.sourceChunkId)?.get(candidate.sourceExactTex) ?? 0) > 1;
    const projected: SourceFormulaLedgerInlineMathPromptCandidate = {
      templateId: candidate.templateId,
      sourceExactTex: candidate.sourceExactTex,
      ...(repeated
        ? {
            contextBefore: candidate.contextBefore.slice(-SOURCE_FORMULA_LEDGER_INLINE_PROMPT_CONTEXT_CHARS),
            contextAfter: candidate.contextAfter.slice(0, SOURCE_FORMULA_LEDGER_INLINE_PROMPT_CONTEXT_CHARS),
          }
        : {}),
    };
    (groups[candidate.sourceChunkId] ??= []).push(projected);
  }
  return groups;
}

/**
 * Extract top-level TeX display environments in source order. An `aligned`, `gathered`,
 * or matrix environment nested inside `equation` remains part of that one equation body.
 */
export function extractSourceFormulaLedgerDisplayEnvironments(
  sourceChunkText: string,
): SourceFormulaLedgerDisplayEnvironment[] {
  const displays: SourceFormulaLedgerDisplayEnvironment[] = [];

  for (const part of resolvedTexPartRecords(sourceChunkText)) {
    for (const span of (part.catalog ?? scanTexDisplays(part.text)).displays) {
      const body = part.text.slice(span.bodyStart, span.bodyEnd);
      displays.push({
        kind: span.kind,
        body: normalizeSourceFormulaLedgerDisplayBody(body),
      });
    }
  }
  return displays;
}

/**
 * Validate source-exact ledger records against one resolved-TeX chunk. This function is
 * deliberately read-only: it never unescapes, splits, reorders, or repairs API-authored TeX.
 */
export function validateSourceFormulaLedgerResolvedTexFidelity(
  artifactJson: unknown,
  sourceChunkText: string,
): string[] {
  const artifact = asRecord(artifactJson);
  if (!artifact) {
    return ["Source Formula Ledger fidelity requires artifactJson to be an object."];
  }
  const equationValues = Array.isArray(artifact.equations) ? artifact.equations : [];
  const exactRecords = equationValues.flatMap((value, index) => {
    const equation = asRecord(value);
    const sourceExactTex = typeof equation?.sourceExactTex === "string"
      ? equation.sourceExactTex
      : "";
    return sourceExactTex.trim()
      ? [{ index, body: normalizeSourceFormulaLedgerDisplayBody(sourceExactTex) }]
      : [];
  });
  const sourceDisplays = extractSourceFormulaLedgerDisplayEnvironments(sourceChunkText);
  const sourceDisplayBodies = new Set(sourceDisplays.map((display) => display.body));
  const issues: string[] = [];

  if (equationValues.length !== sourceDisplays.length) {
    issues.push(
      `Source Formula Ledger equations[] count must equal the resolved TeX display-environment count: received ${equationValues.length} record(s) for ${sourceDisplays.length} source environment(s).`,
    );
  }

  for (const record of exactRecords) {
    if (!sourceDisplayBodies.has(record.body)) {
      issues.push(
        `equations[${record.index}].sourceExactTex is not an exact contiguous transcription of any resolved TeX display environment body.`,
      );
    }
  }

  const sourceMultiplicity = new Map<string, number>();
  const recordMultiplicity = new Map<string, number>();
  for (const display of sourceDisplays) {
    sourceMultiplicity.set(display.body, (sourceMultiplicity.get(display.body) ?? 0) + 1);
  }
  for (const record of exactRecords) {
    if (sourceMultiplicity.has(record.body)) {
      recordMultiplicity.set(record.body, (recordMultiplicity.get(record.body) ?? 0) + 1);
    }
  }
  for (const [body, expectedCount] of sourceMultiplicity) {
    const receivedCount = recordMultiplicity.get(body) ?? 0;
    if (receivedCount !== expectedCount) {
      issues.push(
        `Source Formula Ledger must contain exactly one sourceExactTex record for each resolved TeX display environment body: received ${receivedCount} matching record(s) for ${expectedCount} source environment(s).`,
      );
    }
  }

  let previousRecordOffset = -1;
  for (let displayOffset = 0; displayOffset < sourceDisplays.length; displayOffset += 1) {
    const display = sourceDisplays[displayOffset]!;
    const nextRecordOffset = exactRecords.findIndex(
      (record, recordOffset) => recordOffset > previousRecordOffset && record.body === display.body,
    );
    if (nextRecordOffset < 0) {
      issues.push(
        `Resolved TeX display environment ${displayOffset + 1} (${display.kind}) is missing, duplicated, or out of source order in equations[].sourceExactTex.`,
      );
      continue;
    }
    previousRecordOffset = nextRecordOffset;
  }

  return issues;
}
