// Pure JSON extraction/parsing helpers shared across the workflow engine.
//
// P0 refactor batch 2: mechanical moves out of orchestrator.ts. Zero `this`
// dependence, zero engine-state dependence; bodies are byte-identical to the
// originals so behavior (and every test anchored on it) is unchanged.
import { jsonrepair } from "jsonrepair";

import { asJsonRecord, compactWhitespace } from "./text.js";

export function extractJsonCandidate(content: string): string {
  const trimmed = content.trim();
  const codeBlockMatch = trimmed.match(/```json\s*([\s\S]+?)```/i);
  if (codeBlockMatch?.[1]) {
    return codeBlockMatch[1].trim();
  }

  const genericCodeBlockMatch = trimmed.match(/```\s*([\s\S]+?)```/i);
  if (genericCodeBlockMatch?.[1]) {
    return genericCodeBlockMatch[1].trim();
  }

  const objectStart = trimmed.indexOf("{");
  const arrayStart = trimmed.indexOf("[");
  const start = objectStart >= 0 && arrayStart >= 0 ? Math.min(objectStart, arrayStart) : Math.max(objectStart, arrayStart);
  if (start >= 0) {
    const opening = trimmed[start];
    const closing = opening === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let index = start; index < trimmed.length; index += 1) {
      const char = trimmed[index];

      if (escaped) {
        escaped = false;
        continue;
      }

      if (char === "\\") {
        escaped = true;
        continue;
      }

      if (char === '"') {
        inString = !inString;
        continue;
      }

      if (inString) {
        continue;
      }

      if (char === opening) {
        depth += 1;
        continue;
      }

      if (char === closing) {
        depth -= 1;
        if (depth === 0) {
          return trimmed.slice(start, index + 1).trim();
        }
      }
    }

    return trimmed.slice(start);
  }

  return trimmed;
}

export function repairInvalidJsonBackslashEscapes(source: string): string {
  const text = source || "";
  let repaired = "";

  for (let index = 0; index < text.length; ) {
    const char = text[index];
    if (char !== "\\") {
      repaired += char;
      index += 1;
      continue;
    }

    let slashEnd = index;
    while (text[slashEnd] === "\\") {
      slashEnd += 1;
    }

    const slashRun = text.slice(index, slashEnd);
    const nextChar = text[slashEnd] ?? "";
    const nextFragment = text.slice(slashEnd + 1, slashEnd + 5);
    const validUnicodeEscape = nextChar === "u" && /^[0-9a-fA-F]{4}$/.test(nextFragment);
    const validShortJsonEscape =
      /[bfnrt]/.test(nextChar) && !/[a-z]/.test(text[slashEnd + 1] ?? "");
    const shouldEvenizeRun =
      (/[A-Za-z]/.test(nextChar) && !validUnicodeEscape && !validShortJsonEscape) ||
      !nextChar ||
      !/["\\/bfnrtu]/.test(nextChar);
    repaired += shouldEvenizeRun && slashRun.length % 2 === 1 ? `${slashRun}\\` : slashRun;
    index = slashEnd;
  }

  return repaired;
}

// U6 standardized-envelope tolerance. The workflow response format is converging on ONE
// artifact envelope: {"artifactJson": {...stage payload...}} with optional companions
// (pdfLatex, csvFiles, ...; legacy payload-key aliases: artifact, contract). Front-half
// parsers read bespoke top-level keys, so a response that (correctly) uses the envelope —
// or imitates the back-half format — used to fail them and burn a repair round. When, and
// only when, a parsed object IS an envelope (exactly one object-valued payload key among
// artifactJson/artifact/contract and every other key in the known companion set), unwrap
// it: return the payload with the companion values merged in at keys the payload does not
// define, so envelope-aware readers (the `?? record` fallback + the 13-alias pdfLatex
// reader) keep seeing pdfLatex. Anything else passes through byte-identical.
export const WORKFLOW_ENVELOPE_PAYLOAD_KEYS = ["artifactJson", "artifact", "contract"] as const;
export const WORKFLOW_ENVELOPE_COMPANION_KEYS = new Set([
  "pdfLatex",
  "pdf_latex",
  "reportLatex",
  "report_latex",
  "csvFiles",
  "csv_files",
  "files",
  "attachments",
  "revisionNote",
  "notes",
  "repairAttempt",
  "maxRepairAttempts",
  "fitAttempt",
  "maxFitAttempts",
  "authorLabel",
]);

export function unwrapWorkflowArtifactEnvelope(parsed: unknown): unknown {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return parsed;
  }
  const record = parsed as Record<string, unknown>;
  for (const key of WORKFLOW_ENVELOPE_PAYLOAD_KEYS) {
    const value = record[key];
    if (typeof value !== "string") {
      continue;
    }
    const candidate = value.trim();
    if (!candidate.startsWith("{") && !candidate.startsWith("[")) {
      continue;
    }
    try {
      record[key] = parseJsonPayload(candidate);
    } catch {
      // Leave malformed nested content untouched so the stage can request an API repair.
    }
  }
  const payloadKeys = WORKFLOW_ENVELOPE_PAYLOAD_KEYS.filter(
    (key) => typeof record[key] === "object" && record[key] !== null && !Array.isArray(record[key]),
  );
  if (payloadKeys.length !== 1) {
    return parsed;
  }
  const otherKeys = Object.keys(record).filter((key) => key !== payloadKeys[0]);
  if (!otherKeys.every((key) => WORKFLOW_ENVELOPE_COMPANION_KEYS.has(key))) {
    return parsed;
  }
  const payload = { ...(record[payloadKeys[0]] as Record<string, unknown>) };
  for (const key of otherKeys) {
    if (!(key in payload)) {
      payload[key] = record[key];
    }
  }
  return unwrapWorkflowArtifactEnvelope(payload);
}

export function parseJsonPayload(content: string): unknown {
  const candidate = extractJsonCandidate(content);
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate) as unknown;
  } catch {
    const backslashRepaired = repairInvalidJsonBackslashEscapes(candidate);
    try {
      parsed = JSON.parse(backslashRepaired) as unknown;
    } catch {
      parsed = JSON.parse(jsonrepair(backslashRepaired)) as unknown;
    }
  }

  if (typeof parsed === "string") {
    const nested = parsed.trim();
    if (nested.startsWith("{") || nested.startsWith("[")) {
      return parseJsonPayload(nested);
    }
  }

  return unwrapWorkflowArtifactEnvelope(parsed);
}

export function parseWorkflowJsonRecord(content: string): Record<string, unknown> | undefined {
  if (!content.trim()) return undefined;
  try {
    const parsed = parseJsonPayload(content);
    return asJsonRecord(parsed) ?? undefined;
  } catch {
    return undefined;
  }
}

// One authority for "this inventory row is preserved source context", so the novelty
// screen and the idea board cannot drift apart on which prior art stays inline.
export function isPreservedSourceContextReferenceRow(record: Record<string, unknown>): boolean {
  return (
    record.sourceContext === true ||
    compactWhitespace(String(record.classification ?? "")).toLowerCase() === "preserved_source_context"
  );
}

export interface EmbeddedJsonCopySplit {
  /** The parsed embedded object (every key, as authored). */
  embedded: Record<string, unknown>;
  /** Embedded keys whose value is byte-semantically identical to the top-level field of the same name. */
  duplicateKeys: string[];
  /** Embedded entries with no top-level field of the same name, or a different value there. */
  carried: Record<string, unknown>;
}

/**
 * Split an embedded JSON-string copy of a record (e.g. a `reviewText` field holding the
 * structured review serialized again) into the entries that duplicate a top-level field
 * byte-semantically and the entries that do not. Returns undefined when the field is
 * absent, empty, not a string, or does not parse to a JSON object; the caller then keeps
 * the field exactly as written. Purely mechanical: no value is rewritten or judged.
 */
export function splitEmbeddedJsonCopy(
  record: Record<string, unknown>,
  field: string,
): EmbeddedJsonCopySplit | undefined {
  const raw = record[field];
  if (typeof raw !== "string" || !raw.trim()) {
    return undefined;
  }
  let embedded: Record<string, unknown> | undefined;
  try {
    embedded = asJsonRecord(JSON.parse(raw));
  } catch {
    return undefined;
  }
  if (!embedded) {
    return undefined;
  }
  const duplicateKeys: string[] = [];
  const carried: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(embedded)) {
    if (
      Object.prototype.hasOwnProperty.call(record, key) &&
      JSON.stringify(record[key]) === JSON.stringify(value)
    ) {
      duplicateKeys.push(key);
    } else {
      carried[key] = value;
    }
  }
  return { embedded, duplicateKeys, carried };
}

/**
 * True when a serialized excerpt bundle (`{ excerpts: [{ excerpt: string, ... }] }`)
 * carries at least one non-empty excerpt text. Mechanical presence check only; the
 * caller decides nothing about the content.
 */
export function jsonExcerptBundleHasNonEmptyExcerpt(content: string): boolean {
  const record = parseWorkflowJsonRecord(content);
  const excerpts = record?.excerpts;
  if (!Array.isArray(excerpts)) {
    return false;
  }
  return excerpts.some((entry) => {
    const excerpt = asJsonRecord(entry)?.excerpt;
    return typeof excerpt === "string" && compactWhitespace(excerpt).length > 0;
  });
}
