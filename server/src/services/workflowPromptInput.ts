import { createHash } from "node:crypto";
import type { ModelConfig, NormalizedModelMessage } from "../types.js";
import {
  MIN_WORKFLOW_INPUT_TOKENS,
  ModelTokenCapabilityError,
  resolveDefaultContextWindowTokens,
  resolveDefaultMaxOutputTokens,
  resolveSafetyReserveTokens,
} from "./modelTokenBudget.js";
import {
  inferWorkflowArtifactClassFromPath,
  type WorkflowArtifactClass,
} from "./workflowArtifactClassification.js";

const ARTIFACT_BEGIN = "[[AP_ARTIFACT_BEGIN";
const ARTIFACT_END = "[[AP_ARTIFACT_END";

export type WorkflowPromptArtifactMode = "full" | "handoff" | "chunk" | "metadata";

export interface WorkflowPromptArtifactInput {
  id?: string;
  preserveId?: boolean;
  label: string;
  content?: string;
  sourcePath?: string;
  stage?: string;
  required?: boolean;
  mode?: WorkflowPromptArtifactMode;
  artifactClass?: WorkflowArtifactClass;
  supersedes?: string[];
}

export interface WorkflowPromptArtifactManifestEntry {
  id: string;
  label: string;
  sourcePath?: string;
  stage?: string;
  required: boolean;
  mode: WorkflowPromptArtifactMode;
  artifactClass: WorkflowArtifactClass;
  sha256?: string;
  charCount: number;
  estimatedTokens: number;
  included: boolean;
  duplicateOf?: string;
  missing: boolean;
  supersedes: string[];
  /**
   * Present only when the caller registered a presentation-class artifact (a .tex/.pdf
   * render) as required and its body could not be represented. Renders are never prompt
   * authorities, so the obligation is waived (required=false) instead of standing as an
   * unrepresentable required input; the waiver is recorded here and in the call manifest
   * so the gap stays auditable.
   */
  requiredWaivedReason?: "missing_presentation_artifact";
}

export interface WorkflowPromptArtifactPack {
  text: string;
  artifacts: WorkflowPromptArtifactManifestEntry[];
}

export interface WorkflowPromptChunk {
  id: string;
  messageIndex: number;
  role: NormalizedModelMessage["role"];
  charStart: number;
  charEnd: number;
  charCount: number;
  sha256: string;
  content: string;
}

export interface WorkflowCallInputManifest {
  schemaVersion: "autophysicist-call-input-v1";
  callId: string;
  stage: string;
  modelId: string;
  modelName: string;
  generatedAt: string;
  contextWindowTokens: number;
  outputReserveTokens: number;
  safetyReserveTokens: number;
  inputBudgetTokens: number;
  originalEstimatedInputTokens: number;
  preparedEstimatedInputTokens: number;
  originalMessageCount: number;
  preparedMessageCount: number;
  duplicateMessageCount: number;
  duplicateArtifactCount: number;
  overBudget: boolean;
  artifacts: Array<{
    id: string;
    sha256: string;
    sourcePath?: string;
    mode?: string;
    artifactClass: WorkflowArtifactClass;
  }>;
  excludedArtifacts?: Array<{
    id: string;
    sha256: string;
    sourcePath?: string;
    artifactClass: Exclude<WorkflowArtifactClass, "canonical">;
  }>;
  chunkCoverage: Array<{
    chunkId: string;
    messageIndex: number;
    role: string;
    charStart: number;
    charEnd: number;
    charCount: number;
    sha256: string;
  }>;
  unrepresentedRequiredArtifacts: string[];
  /**
   * Presentation-class artifacts a caller registered as required whose bodies were not
   * representable; buildWorkflowArtifactPack waived their obligation (required=false) and
   * marked the waiver. Additive: absent when no waiver happened, so older manifests and
   * calls without renders are byte-identical to before.
   */
  unrepresentedRequiredPresentationArtifacts?: string[];
  imageAttachments: Array<{
    messageIndex: number;
    sourcePath?: string;
    mediaType: string;
    sha256?: string;
    encodedByteCount: number;
  }>;
  compaction?: {
    used: boolean;
    apiAuthored: boolean;
    handoffFiles?: string[];
    mergeRounds?: number;
  };
  artifactAccess?: {
    used: boolean;
    catalogPath?: string;
    scientificStatePackPath?: string;
    requestRounds?: number;
    retrievedArtifactIds?: string[];
    fallbackReason?: string;
    /**
     * Mechanical record of why Artifact Store planning was or was not activated for this
     * call. Additive: older manifests omit it.
     */
    activationReason?: WorkflowArtifactAccessActivationReason;
  };
  /**
   * Mechanical record that this call re-entered a stage whose previous attempt left a
   * rejected artifact on disk and that the rejected artifact was supplied for repair.
   * Additive: older manifests and fresh calls omit it.
   */
  retryMode?: WorkflowStageRetryMode;
  retryRejectedArtifactPath?: string;
  /**
   * Mechanical record that this call carried the degraded-artifact directive (bounded-return
   * policy: the owning generation kind spent its cross-rerun budget). The marker lives here
   * and on the workflow state, never on the API-authored artifactJson. Additive: calls
   * without the directive omit it.
   */
  degradedArtifactDirective?: {
    applied: true;
    generationKind?: string;
    failedRounds?: number;
  };
  /**
   * Mechanical record that this JSON-phase call of a local-first dual-artifact stage went out
   * with the LaTeX-authoring rule and the schema's example pdfLatex member stripped, because
   * the LaTeX phase is rendered locally from the accepted artifactJson. Additive: calls
   * without the strip omit it.
   */
  latexRuleStrippedForLocalFirst?: true;
}

/**
 * How a stage re-entry relates to its previous attempt.
 * - repair_from_previous: the previous attempt's artifactJson was rejected for mechanical
 *   defects only; it is supplied verbatim with those defects so the API repairs rather than
 *   re-authors from scratch. The engine never edits the rejected artifact.
 */
export type WorkflowStageRetryMode = "repair_from_previous";

/**
 * Why Artifact Store planning was (or was not) activated for one model call.
 * - over_budget: the exact inline prompt exceeds the input budget (lossless overflow path).
 * - forced_above_fraction: the caller requested planning and the prepared prompt is at or
 *   above the operator-configured force fraction of the budget.
 * - skipped_below_fraction: the caller requested planning but the prepared prompt fits
 *   below the force fraction, so the direct inline prompt is kept.
 * - not_requested: no overflow and no caller request.
 * - no_registered_artifacts: the call carried no registrable artifacts.
 * - skipped_transport_only_call: the caller marked the call as transport-only.
 */
export type WorkflowArtifactAccessActivationReason =
  | "over_budget"
  | "forced_above_fraction"
  | "skipped_below_fraction"
  | "not_requested"
  | "no_registered_artifacts"
  | "skipped_transport_only_call"
  /** A required attachment travels as a bounded head window; the API needs artifact access to read the rest. */
  | "bounded_required_attachment"
  /** An optional attachment travels as a bounded head window; planning gives the API access to the rest. */
  | "bounded_attachment"
  /** The provider rejected the inline prompt as too long; planning is retried once. */
  | "provider_context_length_error";

export interface PreparedWorkflowPromptCall {
  messages: NormalizedModelMessage[];
  manifest: WorkflowCallInputManifest;
  chunks: WorkflowPromptChunk[];
}

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function slugifyArtifactId(value: string): string {
  const normalized = value
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return normalized || "artifact";
}

/**
 * Provider-side "prompt too long" rejection (input-side only). Output-length stops
 * (finish_reason=length, output token limit) are a different condition and are excluded so
 * a truncated answer is never retried through Artifact Store planning.
 */
export function isProviderContextLengthError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (!message) return false;
  // Output-side stops (the adapter's own finish_reason text) and rate limits are not
  // prompt-length rejections; a retry through planning would not help either of them.
  if (/finish_reason\s*=|output (?:length|token)|tokens? per (?:min|minute)|\bTPM\b|rate limit|too many requests/i.test(message)) {
    return false;
  }
  // The free-form "exceeds" arms need a length noun nearby so quota, size, policy, or
  // deadline rejections that merely say "exceeds" are not mistaken for prompt length.
  return /context[_ -]?length|context[_ -]?window|context limit|maximum context|prompt is too long|prompt too long|too many tokens|input (?:is )?too long|input length|input token count|exceeds? the maximum number of tokens|(?:input|prompt|request|context)[^.\n]{0,60}exceeds?[^.\n]{0,40}(?:token|length|context|window)|exceeds?[^.\n]{0,60}(?:context|input)[^.\n]{0,20}(?:length|window|token|limit)|request (?:entity )?too large|payload too large|\b413\b[^.\n]{0,40}(?:too large|entity)/i.test(
    message,
  );
}

export function estimateWorkflowTokens(value: string): number {
  if (!value) {
    return 0;
  }
  // A conservative tokenizer-independent estimate. UTF-8 byte length protects mixed
  // Chinese/scientific text while the character estimate protects dense JSON/LaTeX.
  return Math.ceil(Math.max(value.length / 3.5, Buffer.byteLength(value, "utf8") / 3));
}

export function resolveModelContextWindowTokens(model: ModelConfig): number {
  return resolveDefaultContextWindowTokens(model);
}

export function resolveWorkflowInputBudget(model: ModelConfig): {
  contextWindowTokens: number;
  outputReserveTokens: number;
  safetyReserveTokens: number;
  inputBudgetTokens: number;
} {
  const contextWindowTokens = resolveModelContextWindowTokens(model);
  const requestedOutput = resolveDefaultMaxOutputTokens(model);
  const outputReserveTokens = requestedOutput;
  const safetyReserveTokens = resolveSafetyReserveTokens(model, contextWindowTokens);
  const inputBudgetTokens = contextWindowTokens - outputReserveTokens - safetyReserveTokens;
  if (inputBudgetTokens < MIN_WORKFLOW_INPUT_TOKENS) {
    throw new ModelTokenCapabilityError(
      `Model ${JSON.stringify(model.id || model.model)} leaves only ${inputBudgetTokens.toLocaleString("en-US")} prompt tokens after reserving ` +
        `${outputReserveTokens.toLocaleString("en-US")} output tokens and ${safetyReserveTokens.toLocaleString("en-US")} safety tokens inside its ` +
        `${contextWindowTokens.toLocaleString("en-US")} context window. AutoPhysicist workflows require at least ${MIN_WORKFLOW_INPUT_TOKENS.toLocaleString("en-US")} prompt tokens.`,
    );
  }
  return { contextWindowTokens, outputReserveTokens, safetyReserveTokens, inputBudgetTokens };
}

export function buildWorkflowArtifactPack(inputs: WorkflowPromptArtifactInput[]): WorkflowPromptArtifactPack {
  const seenHashes = new Map<string, string>();
  const artifacts: WorkflowPromptArtifactManifestEntry[] = [];
  const rendered: string[] = [];

  for (const [index, input] of inputs.entries()) {
    const content = input.content ?? "";
    const missing = !content;
    const sha256 = missing ? undefined : sha256Text(content);
    const baseId = slugifyArtifactId(input.id || input.label);
    const id = input.preserveId
      ? baseId
      : `${baseId}-${sha256?.slice(0, 12) ?? `missing-${index + 1}`}`;
    const artifactClass = input.artifactClass ?? inferWorkflowArtifactClassFromPath(input.sourcePath);
    const dedupeKey = sha256 ? `${artifactClass}:${sha256}` : undefined;
    const duplicateOf = dedupeKey ? seenHashes.get(dedupeKey) : undefined;
    const included = !missing && !duplicateOf;
    if (dedupeKey && !duplicateOf) {
      seenHashes.set(dedupeKey, id);
    }
    // Builder-level fuse: a presentation-class render (.tex/.pdf) is never a prompt
    // authority, so an unrepresentable one must not stand as a required input the model
    // is told it lacks. The obligation is waived mechanically and the waiver recorded;
    // the canonical twin (when the caller attached one) carries the science.
    const requiredRequested = input.required ?? false;
    const presentationRequirementWaived = missing && requiredRequested && artifactClass === "presentation";

    const entry: WorkflowPromptArtifactManifestEntry = {
      id,
      label: input.label,
      sourcePath: input.sourcePath,
      stage: input.stage,
      required: presentationRequirementWaived ? false : requiredRequested,
      mode: input.mode ?? "full",
      artifactClass,
      sha256,
      charCount: content.length,
      estimatedTokens: estimateWorkflowTokens(content),
      included,
      duplicateOf,
      missing,
      supersedes: input.supersedes ?? [],
      ...(presentationRequirementWaived ? { requiredWaivedReason: "missing_presentation_artifact" as const } : {}),
    };
    artifacts.push(entry);

    if (duplicateOf) {
      rendered.push(
        `[[AP_ARTIFACT_REFERENCE id=${id} duplicate_of=${duplicateOf} sha256=${sha256} label=${JSON.stringify(input.label)}]]`,
      );
      continue;
    }

    if (missing) {
      rendered.push(
        `[[AP_ARTIFACT_MISSING id=${id} required=${entry.required ? "true" : "false"} artifact_class=${entry.artifactClass} label=${JSON.stringify(input.label)} source_path=${JSON.stringify(input.sourcePath ?? "")}${
          presentationRequirementWaived ? ` required_waived=${entry.requiredWaivedReason}` : ""
        }]]`,
      );
      continue;
    }

    const metadata = JSON.stringify({
      id,
      label: input.label,
      sha256,
      sourcePath: input.sourcePath,
      stage: input.stage,
      mode: entry.mode,
      artifactClass: entry.artifactClass,
      required: entry.required,
      supersedes: entry.supersedes,
    });
    // NOTE: mode is a manifest ANNOTATION only — the body is always embedded in full,
    // because the entry's sha256 is an integrity hash of the complete content and
    // downstream mechanical checks verify the embedded body against it. Summarizing
    // a "metadata" entry here would break that integrity contract; callers wanting a
    // smaller footprint must summarize BEFORE registering the artifact.
    rendered.push(`${ARTIFACT_BEGIN} ${metadata}]]\n${content}\n${ARTIFACT_END} id=${id}]]`);
  }

  return { text: rendered.join("\n\n"), artifacts };
}

export interface ParsedWorkflowArtifactMarker {
  id: string;
  label: string;
  sha256: string;
  sourcePath?: string;
  stage?: string;
  mode?: string;
  artifactClass: WorkflowArtifactClass;
  required: boolean;
  supersedes: string[];
  start: number;
  end: number;
  text: string;
  content: string;
}

export interface ParsedWorkflowArtifactReferenceMarker {
  id: string;
  duplicateOf: string;
  sha256: string;
  label: string;
  start: number;
  end: number;
  text: string;
}

export function parseWorkflowArtifactMarkers(content: string): ParsedWorkflowArtifactMarker[] {
  const markers: ParsedWorkflowArtifactMarker[] = [];
  const pattern = /\[\[AP_ARTIFACT_BEGIN\s+(\{[^\n]*\})\]\]\r?\n?([\s\S]*?)\r?\n?\[\[AP_ARTIFACT_END\s+id=([^\]]+)\]\]/g;
  for (const match of content.matchAll(pattern)) {
    if (match.index === undefined) {
      continue;
    }
    try {
      const metadata = JSON.parse(match[1]) as Record<string, unknown>;
      const id = String(metadata.id ?? match[2] ?? "");
      const sha256 = String(metadata.sha256 ?? "");
      if (!id || !sha256) {
        continue;
      }
      markers.push({
        id,
        label: typeof metadata.label === "string" ? metadata.label : id,
        sha256,
        sourcePath: typeof metadata.sourcePath === "string" ? metadata.sourcePath : undefined,
        stage: typeof metadata.stage === "string" ? metadata.stage : undefined,
        mode: typeof metadata.mode === "string" ? metadata.mode : undefined,
        artifactClass:
          metadata.artifactClass === "presentation" || metadata.artifactClass === "history_debug"
            ? metadata.artifactClass
            : "canonical",
        required: metadata.required === true,
        supersedes: Array.isArray(metadata.supersedes)
          ? metadata.supersedes.filter((entry): entry is string => typeof entry === "string")
          : [],
        start: match.index,
        end: match.index + match[0].length,
        text: match[0],
        content: match[2] ?? "",
      });
    } catch {
      // A malformed marker is left untouched. Prompt preparation never rewrites
      // unrecognized scientific content.
    }
  }
  return markers;
}

/**
 * Parse byte-identical transport aliases emitted by buildWorkflowArtifactPack.
 * Reference markers do not carry a second scientific body: duplicateOf is the
 * canonical current-call identity that validator-bound arrays must use.
 */
export function parseWorkflowArtifactReferenceMarkers(
  content: string,
): ParsedWorkflowArtifactReferenceMarker[] {
  const references: ParsedWorkflowArtifactReferenceMarker[] = [];
  const pattern = /\[\[AP_ARTIFACT_REFERENCE\s+id=([^\s\]]+)\s+duplicate_of=([^\s\]]+)\s+sha256=([a-f0-9]{64})(?:\s+label=("(?:\\.|[^"\\])*"|[^\]\r\n]+))?\]\]/gi;
  for (const match of content.matchAll(pattern)) {
    if (match.index === undefined) continue;
    const id = (match[1] ?? "").trim();
    const duplicateOf = (match[2] ?? "").trim();
    const sha256 = (match[3] ?? "").trim().toLowerCase();
    if (!id || !duplicateOf || !sha256) continue;
    const rawLabel = (match[4] ?? "").trim();
    let label = rawLabel || id;
    if (rawLabel) {
      try {
        const parsedLabel = JSON.parse(rawLabel) as unknown;
        if (typeof parsedLabel === "string") label = parsedLabel;
      } catch {
        // Legacy unquoted labels remain usable as transport metadata.
      }
    }
    references.push({
      id,
      duplicateOf,
      sha256,
      label,
      start: match.index,
      end: match.index + match[0].length,
      text: match[0],
    });
  }
  return references;
}

export function collectWorkflowArtifactAliasIdentityMap(
  content: string,
): Record<string, string> {
  const aliases: Record<string, string> = {};
  const bodiesById = new Map(
    parseWorkflowArtifactMarkers(content).map((marker) => [marker.id, marker] as const),
  );
  for (const reference of parseWorkflowArtifactReferenceMarkers(content)) {
    const canonical = bodiesById.get(reference.duplicateOf);
    if (!canonical) {
      throw new Error(
        `Workflow artifact alias ${reference.id} references unavailable canonical artifact ${reference.duplicateOf}.`,
      );
    }
    if (canonical.sha256.toLowerCase() !== reference.sha256.toLowerCase()) {
      throw new Error(
        `Workflow artifact alias ${reference.id} SHA-256 does not match canonical artifact ${reference.duplicateOf}.`,
      );
    }
    if (canonical.artifactClass !== "canonical") continue;
    // A self-reference (id === duplicate_of) is an identity, not an alias: the id
    // IS the canonical id. Recording it would make validators reject the canonical
    // id itself as "an alias of itself" - an unwinnable repair loop.
    if (reference.id === reference.duplicateOf) continue;
    const existing = aliases[reference.id];
    if (existing && existing !== reference.duplicateOf) {
      throw new Error(
        `Workflow artifact alias ${reference.id} maps to conflicting canonical artifacts ${existing} and ${reference.duplicateOf}.`,
      );
    }
    aliases[reference.id] = reference.duplicateOf;
  }
  return aliases;
}

/**
 * Collect every distinct scientific artifact obligation in a rendered prompt
 * pack. Exact bodies and explicit missing markers require coverage. A
 * byte-identical AP_ARTIFACT_REFERENCE is only a transport alias for the
 * canonical body named by duplicate_of, so it must not create a second
 * scientific coverage obligation or a redundant API repair round.
 */
export function collectWorkflowArtifactPackIds(content: string): string[] {
  const ids = new Set(
    parseWorkflowArtifactMarkers(content)
      .filter((marker) => marker.artifactClass === "canonical")
      .map((marker) => marker.id),
  );
  const markerPattern = /\[\[AP_ARTIFACT_MISSING\s+id=([^\s\]]+)\s+required=(?:true|false)\s+artifact_class=canonical\b[^\]]*\]\]/g;
  for (const match of content.matchAll(markerPattern)) {
    const id = (match[1] ?? "").trim();
    if (id) ids.add(id);
  }
  return [...ids];
}

export function replaceWorkflowArtifactBodiesWithReferences(
  messages: NormalizedModelMessage[],
): { messages: NormalizedModelMessage[]; artifacts: ParsedWorkflowArtifactMarker[] } {
  const artifacts: ParsedWorkflowArtifactMarker[] = [];
  const prepared = messages.map((message) => {
    const markers = parseWorkflowArtifactMarkers(message.content);
    if (!markers.length) {
      return { ...message };
    }
    let cursor = 0;
    const parts: string[] = [];
    for (const marker of markers) {
      artifacts.push(marker);
      parts.push(message.content.slice(cursor, marker.start));
      parts.push(marker.artifactClass === "canonical"
        ? `[[AP_ARTIFACT_STORED id=${marker.id} sha256=${marker.sha256} artifact_class=canonical label=${JSON.stringify(marker.label)}]]`
        : `[[AP_ARTIFACT_EXCLUDED id=${marker.id} sha256=${marker.sha256} artifact_class=${marker.artifactClass} label=${JSON.stringify(marker.label)}]]`);
      cursor = marker.end;
    }
    parts.push(message.content.slice(cursor));
    return { ...message, content: parts.join("") };
  });
  return { messages: prepared, artifacts };
}

function dedupeArtifactMarkers(
  messages: NormalizedModelMessage[],
): {
  messages: NormalizedModelMessage[];
  duplicateArtifactCount: number;
  artifacts: WorkflowCallInputManifest["artifacts"];
  excludedArtifacts: NonNullable<WorkflowCallInputManifest["excludedArtifacts"]>;
} {
  const seen = new Map<string, string>();
  const artifacts = new Map<string, WorkflowCallInputManifest["artifacts"][number]>();
  const excludedArtifacts = new Map<
    string,
    NonNullable<WorkflowCallInputManifest["excludedArtifacts"]>[number]
  >();
  let duplicateArtifactCount = 0;

  const prepared = messages.map((message) => {
    const markers = parseWorkflowArtifactMarkers(message.content);
    if (!markers.length) {
      return { ...message };
    }
    let cursor = 0;
    const parts: string[] = [];
    for (const marker of markers) {
      parts.push(message.content.slice(cursor, marker.start));
      if (marker.artifactClass !== "canonical") {
        excludedArtifacts.set(marker.id, {
          id: marker.id,
          sha256: marker.sha256,
          sourcePath: marker.sourcePath,
          artifactClass: marker.artifactClass,
        });
        parts.push(
          `[[AP_ARTIFACT_EXCLUDED id=${marker.id} sha256=${marker.sha256} artifact_class=${marker.artifactClass}]]`,
        );
        cursor = marker.end;
        continue;
      }
      const firstId = seen.get(marker.sha256);
      if (firstId) {
        duplicateArtifactCount += 1;
        parts.push(`[[AP_ARTIFACT_REFERENCE id=${marker.id} duplicate_of=${firstId} sha256=${marker.sha256}]]`);
      } else {
        seen.set(marker.sha256, marker.id);
        parts.push(marker.text);
        artifacts.set(marker.id, {
          id: marker.id,
          sha256: marker.sha256,
          sourcePath: marker.sourcePath,
          mode: marker.mode,
          artifactClass: marker.artifactClass,
        });
      }
      cursor = marker.end;
    }
    parts.push(message.content.slice(cursor));
    return { ...message, content: parts.join("") };
  });

  return {
    messages: prepared,
    duplicateArtifactCount,
    artifacts: [...artifacts.values()],
    excludedArtifacts: [...excludedArtifacts.values()],
  };
}

function dedupeExactMessages(messages: NormalizedModelMessage[]): {
  messages: NormalizedModelMessage[];
  duplicateMessageCount: number;
} {
  const seen = new Set<string>();
  const prepared: NormalizedModelMessage[] = [];
  let duplicateMessageCount = 0;
  for (const message of messages) {
    const attachmentIdentity = (message.imageAttachments ?? [])
      .map((attachment) =>
        [
          attachment.mediaType,
          attachment.sourcePath ?? "",
          attachment.sha256 ?? sha256Text(attachment.dataUrl),
        ].join(":"),
      )
      .join("|");
    const key = `${message.role}:${sha256Text(message.content)}:${attachmentIdentity}`;
    if (seen.has(key)) {
      duplicateMessageCount += 1;
      continue;
    }
    seen.add(key);
    prepared.push({ ...message });
  }
  return { messages: prepared, duplicateMessageCount };
}

function findUnrepresentedRequiredArtifacts(messages: NormalizedModelMessage[]): string[] {
  const ids = new Set<string>();
  const pattern = /\[\[AP_ARTIFACT_MISSING\s+id=([^\s\]]+)\s+required=true\s+artifact_class=canonical\b[^\]]*\]\]/g;
  for (const message of messages) {
    for (const match of message.content.matchAll(pattern)) {
      if (match[1]) {
        ids.add(match[1]);
      }
    }
  }
  return [...ids];
}

/**
 * Presentation-class artifacts whose required obligation buildWorkflowArtifactPack waived
 * because their render was unrepresentable. Parallel to findUnrepresentedRequiredArtifacts:
 * those ids stay out of the canonical required list (a render is never the authority) but
 * remain visible in the call manifest.
 */
function findUnrepresentedRequiredPresentationArtifacts(messages: NormalizedModelMessage[]): string[] {
  const ids = new Set<string>();
  const pattern =
    /\[\[AP_ARTIFACT_MISSING\s+id=([^\s\]]+)\s+required=false\s+artifact_class=presentation\b[^\]]*\srequired_waived=missing_presentation_artifact\]\]/g;
  for (const message of messages) {
    for (const match of message.content.matchAll(pattern)) {
      if (match[1]) {
        ids.add(match[1]);
      }
    }
  }
  return [...ids];
}

export function splitWorkflowTextLosslessly(text: string, maxChars: number): Array<{
  charStart: number;
  charEnd: number;
  content: string;
}> {
  if (!text) {
    return [];
  }
  const limit = Math.max(1_000, Math.round(maxChars));
  const chunks: Array<{ charStart: number; charEnd: number; content: string }> = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + limit);
    if (end < text.length) {
      const minimumBoundary = start + Math.floor(limit * 0.6);
      const newlineBoundary = text.lastIndexOf("\n", end);
      if (newlineBoundary >= minimumBoundary) {
        end = newlineBoundary + 1;
      }
    }
    const content = text.slice(start, end);
    chunks.push({ charStart: start, charEnd: end, content });
    start = end;
  }
  return chunks;
}

export function splitWorkflowTextLosslesslyByTokenBudget(text: string, maxTokens: number): Array<{
  charStart: number;
  charEnd: number;
  content: string;
}> {
  if (!text) {
    return [];
  }

  const tokenLimit = Math.max(1_000, Math.round(maxTokens));
  const chunks: Array<{ charStart: number; charEnd: number; content: string }> = [];
  let start = 0;

  while (start < text.length) {
    let low = start + 1;
    let high = Math.min(text.length, start + tokenLimit * 4);
    let bestEnd = start + 1;

    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (estimateWorkflowTokens(text.slice(start, middle)) <= tokenLimit) {
        bestEnd = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }

    let end = bestEnd;
    if (end < text.length) {
      const minimumBoundary = start + Math.floor((end - start) * 0.6);
      const boundaryPatterns = [
        "\n[[AP_ARTIFACT_END",
        "\nclass ",
        "\ndef ",
        "\nasync def ",
        "\nexport class ",
        "\nexport function ",
        "\nfunction ",
        "\ninterface ",
        "\n\\section",
        "\n\\subsection",
        "\n\n",
      ];
      let preferredBoundary = -1;
      for (const pattern of boundaryPatterns) {
        const candidate = text.lastIndexOf(pattern, end);
        if (candidate >= minimumBoundary) {
          preferredBoundary = Math.max(preferredBoundary, candidate + (pattern === "\n\n" ? 2 : 1));
        }
      }
      const newlineBoundary = text.lastIndexOf("\n", end);
      if (preferredBoundary >= minimumBoundary) {
        end = preferredBoundary;
      } else if (newlineBoundary >= minimumBoundary) {
        end = newlineBoundary + 1;
      }
    }

    const content = text.slice(start, end);
    chunks.push({ charStart: start, charEnd: end, content });
    start = end;
  }

  return chunks;
}

export function prepareWorkflowPromptCall(
  model: ModelConfig,
  messages: NormalizedModelMessage[],
  stage: string,
  callId: string,
): PreparedWorkflowPromptCall {
  const originalEstimatedInputTokens = messages.reduce(
    (sum, message) => sum + estimateWorkflowTokens(message.content),
    0,
  );
  const exactMessageResult = dedupeExactMessages(messages);
  const artifactResult = dedupeArtifactMarkers(exactMessageResult.messages);
  const budget = resolveWorkflowInputBudget(model);
  const preparedEstimatedInputTokens = artifactResult.messages.reduce(
    (sum, message) => sum + estimateWorkflowTokens(message.content),
    0,
  );
  // Every oversized-input chunk is converted into an API-authored handoff. Keep
  // the exact chunk smaller than both the model input budget and the handoff's
  // output capacity; otherwise a 16k-output handoff could be asked to preserve a
  // much larger scientific chunk. The token-aware splitter remains lossless.
  const handoffOutputCapacityTokens = budget.outputReserveTokens;
  const chunkTokenLimit = Math.max(
    4_000,
    Math.min(
      Math.max(4_000, budget.inputBudgetTokens - 4_000),
      Math.floor(handoffOutputCapacityTokens * 0.7),
    ),
  );
  const chunks: WorkflowPromptChunk[] = [];
  for (const [messageIndex, message] of artifactResult.messages.entries()) {
    for (const [chunkIndex, chunk] of splitWorkflowTextLosslesslyByTokenBudget(message.content, chunkTokenLimit).entries()) {
      const sha256 = sha256Text(chunk.content);
      chunks.push({
        id: `message-${messageIndex + 1}-chunk-${chunkIndex + 1}-${sha256.slice(0, 12)}`,
        messageIndex,
        role: message.role,
        charStart: chunk.charStart,
        charEnd: chunk.charEnd,
        charCount: chunk.content.length,
        sha256,
        content: chunk.content,
      });
    }
  }

  const unrepresentedRequiredPresentationArtifacts = findUnrepresentedRequiredPresentationArtifacts(
    artifactResult.messages,
  );
  const manifest: WorkflowCallInputManifest = {
    schemaVersion: "autophysicist-call-input-v1",
    callId,
    stage,
    modelId: model.id,
    modelName: model.model,
    generatedAt: new Date().toISOString(),
    ...budget,
    originalEstimatedInputTokens,
    preparedEstimatedInputTokens,
    originalMessageCount: messages.length,
    preparedMessageCount: artifactResult.messages.length,
    duplicateMessageCount: exactMessageResult.duplicateMessageCount,
    duplicateArtifactCount: artifactResult.duplicateArtifactCount,
    overBudget: preparedEstimatedInputTokens > budget.inputBudgetTokens,
    artifacts: artifactResult.artifacts,
    excludedArtifacts: artifactResult.excludedArtifacts,
    chunkCoverage: chunks.map((chunk) => ({
      chunkId: chunk.id,
      messageIndex: chunk.messageIndex,
      role: chunk.role,
      charStart: chunk.charStart,
      charEnd: chunk.charEnd,
      charCount: chunk.charCount,
      sha256: chunk.sha256,
    })),
    unrepresentedRequiredArtifacts: findUnrepresentedRequiredArtifacts(artifactResult.messages),
    ...(unrepresentedRequiredPresentationArtifacts.length
      ? { unrepresentedRequiredPresentationArtifacts }
      : {}),
    imageAttachments: artifactResult.messages.flatMap((message, messageIndex) =>
      (message.imageAttachments ?? []).map((attachment) => ({
        messageIndex,
        sourcePath: attachment.sourcePath,
        mediaType: attachment.mediaType,
        sha256: attachment.sha256,
        encodedByteCount: Buffer.byteLength(attachment.dataUrl, "utf8"),
      })),
    ),
  };
  return { messages: artifactResult.messages, manifest, chunks };
}

export function groupWorkflowTextsWithinTokenBudget(
  entries: Array<{ id: string; content: string }>,
  tokenBudget: number,
): Array<Array<{ id: string; content: string }>> {
  const groups: Array<Array<{ id: string; content: string }>> = [];
  let current: Array<{ id: string; content: string }> = [];
  let currentTokens = 0;
  for (const entry of entries) {
    const entryTokens = estimateWorkflowTokens(entry.content);
    if (current.length && currentTokens + entryTokens > tokenBudget) {
      groups.push(current);
      current = [];
      currentTokens = 0;
    }
    current.push(entry);
    currentTokens += entryTokens;
  }
  if (current.length) {
    groups.push(current);
  }
  return groups;
}
