import type { ResearchManuscriptFigureDisposition } from "../types.js";

const ALLOWED_DISPOSITIONS = new Set<ResearchManuscriptFigureDisposition["disposition"]>([
  "main_text",
  "supplemental",
  "omitted",
]);

export interface ManuscriptFigureDispositionAudit {
  entries: ResearchManuscriptFigureDisposition[];
  issues: string[];
  missingFigureFiles: string[];
}

export function manuscriptFigureIdentity(value: unknown): string {
  const normalized = typeof value === "string" ? value.trim().replace(/\\/g, "/") : "";
  const fileName = normalized.split("/").filter(Boolean).pop() ?? "";
  return fileName.toLowerCase();
}

export function parseManuscriptFigureDisposition(
  value: unknown,
): ResearchManuscriptFigureDisposition[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return [];
    }
    const record = entry as Record<string, unknown>;
    const file = typeof record.file === "string" ? record.file.trim() : "";
    const disposition =
      typeof record.disposition === "string" ? record.disposition.trim().toLowerCase() : "";
    const rationale = typeof record.rationale === "string" ? record.rationale.trim() : "";
    if (
      !file ||
      !ALLOWED_DISPOSITIONS.has(disposition as ResearchManuscriptFigureDisposition["disposition"])
    ) {
      return [];
    }
    return [{
      file,
      disposition: disposition as ResearchManuscriptFigureDisposition["disposition"],
      rationale,
    }];
  });
}

export function auditManuscriptFigureDisposition(
  generatedFigureFiles: string[],
  value: unknown,
): ManuscriptFigureDispositionAudit {
  const expectedByIdentity = new Map<string, string>();
  for (const file of generatedFigureFiles) {
    const identity = manuscriptFigureIdentity(file);
    if (identity && !expectedByIdentity.has(identity)) {
      expectedByIdentity.set(identity, file);
    }
  }

  const entries = parseManuscriptFigureDisposition(value);
  const issues: string[] = [];
  if (expectedByIdentity.size > 0 && !Array.isArray(value)) {
    issues.push("missing artifactJson.figureDisposition array");
  }

  const seen = new Set<string>();
  for (const entry of entries) {
    const identity = manuscriptFigureIdentity(entry.file);
    if (!identity) {
      issues.push("figureDisposition contains an entry without a usable file name");
      continue;
    }
    if (seen.has(identity)) {
      issues.push(`figureDisposition classifies ${entry.file} more than once`);
      continue;
    }
    seen.add(identity);
    if (!expectedByIdentity.has(identity)) {
      issues.push(`figureDisposition references an unknown generated figure: ${entry.file}`);
    }
    if (!entry.rationale) {
      issues.push(`figureDisposition is missing a rationale for ${entry.file}`);
    }
  }

  const missingFigureFiles = [...expectedByIdentity.entries()]
    .filter(([identity]) => !seen.has(identity))
    .map(([, file]) => file);
  if (missingFigureFiles.length) {
    issues.push(
      `figureDisposition does not classify every generated figure: ${missingFigureFiles.join(", ")}`,
    );
  }

  return {
    entries,
    issues: Array.from(new Set(issues)),
    missingFigureFiles,
  };
}
