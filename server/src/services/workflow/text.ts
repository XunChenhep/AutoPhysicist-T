// Pure text/shape helpers shared across the workflow engine.
//
// P0 refactor batch 1: these functions are mechanical moves out of
// orchestrator.ts. They have zero `this` dependence, zero engine-state
// dependence, and no domain vocabulary; their bodies are byte-identical to the
// originals so behavior (and every test anchored on it) is unchanged.

export function compactWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function deriveMechanicalTextId(text: string, sourceRef: string): string {
  const explicitId = text.trim().match(/^([A-Za-z0-9][A-Za-z0-9_.-]*):(?:\s|$)/u)?.[1];
  return explicitId || sourceRef;
}

export function normalizeUnknownWorkflowText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeUnknownWorkflowText(item)).filter(Boolean).join("; ");
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }
  return "";
}

export function uniqueWorkflowStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const value of values) {
    const normalized = compactWhitespace(value);
    if (!normalized) {
      continue;
    }
    const key = normalized.replace(/\\/g, "/").toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(normalized);
  }
  return unique;
}

export function stringArrayFromUnknown(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((entry) => normalizeUnknownWorkflowText(entry)).filter(Boolean)
    : [];
}

export function asJsonRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

export function normalizedSet(values: string[]): string[] {
  return [...new Set(values.filter((value) => Boolean(value.trim())))].sort();
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((entry) => typeof entry === "string" ? entry : "").filter((entry) => Boolean(entry.trim()))
    : [];
}

/**
 * Canonical form of a bibliography key for MATCHING only (display keys stay verbatim):
 * case-insensitive and tolerant of a trailing e-print version suffix, so `key_v2` and
 * `key` count as the same citation. Purely lexical; never rewrites a key.
 */
export function canonicalCitationKeyForMatch(value: string): string {
  return value.trim().toLowerCase().replace(/v\d+$/, "");
}
