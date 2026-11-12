import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import type { AuthorProfile, ResearchCitationPlanEntry } from "../types.js";
import { splitEmbeddedJsonCopy } from "./workflow/json.js";
import { collectBblCitationKeys } from "./workflow/literatureTransport.js";
import { canonicalCitationKeyForMatch } from "./workflow/text.js";

/** Key under which a transport handoff carries embedded-copy entries that differ from the record. */
export const API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY = "apiAuthoredReviewFieldsNotInRecord";

/**
 * Operators restore the per-page compiled reading-order text in the Journal-Fit Review copy
 * of the compile/render audit with AP_MANUSCRIPT_AUDIT_PAGE_TEXT=1 (the disk audit always
 * keeps it; Manuscript Review always receives it).
 */
export function isManuscriptAuditPageTextTransportForced(): boolean {
  const raw = String(process.env.AP_MANUSCRIPT_AUDIT_PAGE_TEXT ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "on";
}

export interface ManuscriptReviewFileFact {
  path: string;
  exists: boolean;
  byteSize?: number;
  sha256?: string;
}

export interface ManuscriptLatexLogFacts {
  latexErrors: string[];
  undefinedCitationKeys: string[];
  hasUndefinedReferences: boolean;
  overfullHBoxes: Array<{ widthPt: number; location: string }>;
  overfullVBoxes: Array<{ heightPt: number; location: string }>;
  underfullHBoxCount: number;
  underfullVBoxCount: number;
  warningLines: string[];
}

export interface ManuscriptReviewPageMetric {
  page: number;
  extractedTextCharacters: number;
  extractedWordCount: number;
  compiledReadingOrderText: string;
  textDensityRelativeToMostPopulatedPage: number;
  previewPath?: string;
  previewWidth?: number;
  previewHeight?: number;
  previewSha256?: string;
  previewIssue?: string;
}

export interface ManuscriptReviewEvidenceBundle {
  manuscriptJsonHandoff: string;
  manuscriptJsonHandoffPath: string;
  compiledBibliography: string;
  compiledBibliographyPath?: string;
  compiledBbl: string;
  compiledBblPath?: string;
  /**
   * The audit as this call receives it. Equal to the disk audit unless
   * `promptProjection.omitPageText` removed the per-page reading-order text from the call
   * copy (the disk file at compileAuditPath always keeps it).
   */
  compileAuditJson: string;
  compileAuditPath: string;
  derivationReviewJsonHandoff?: string;
  derivationReviewJsonHandoffPath?: string;
  pagePreviewFiles: string[];
  /** `\cite{}` keys of the manuscript TeX, unique, in order of first use. */
  citationKeysUsedByManuscript: string[];
  /** `\bibitem{}` keys of the compiled .bbl (empty when no .bbl exists). */
  compiledBblCitationKeys: string[];
  /** Set when the PDF inspection was reused from an earlier audit whose input identity matched. */
  reusedCompileAuditPath?: string;
  /**
   * The single alias-aware computation of the citation facts (tex + staged references.bib +
   * citation plan) this audit was built from; the same object travels to the call as the
   * frozen facts and to the apply gate (which re-checks the input SHA-256 identity).
   */
  citationFacts: ManuscriptCitationFacts;
}

/** SHA-256 identity of every input the compile/render audit is a function of. */
export interface ManuscriptReviewAuditInputIdentity {
  schemaVersion: "autophysicist-manuscript-review-audit-input-identity-v1";
  manuscriptTexSha256: string;
  manuscriptJsonSha256: string;
  manuscriptPdfSha256: string;
  compiledBibliographySha256: string;
  compiledBblSha256: string;
  compileLogSha256: string;
  derivationReviewSha256: string;
  citationPlanSha256: string;
  authorsSha256: string;
}

export type ManuscriptPdfInspection = {
  parseStatus: "parsed_with_previews" | "parsed_without_complete_previews" | "unreadable";
  pageCount?: number;
  pages: ManuscriptReviewPageMetric[];
  issue?: string;
};

export type ManuscriptPdfInspector = (options: {
  workspacePath: string;
  pdfPath: string;
  previewDirectory: string;
}) => Promise<ManuscriptPdfInspection>;

export interface ManuscriptCitationPlanBucketCoverageFact {
  bucket: ResearchCitationPlanEntry["bucket"];
  label: string;
  targetSections: string[];
  declaredMinimumCitationCount: number;
  assignedCitationKeys: string[];
  assignedReferencesWithoutCitationKeys: string[];
  citedAssignedKeys: string[];
  missingAssignedKeys: string[];
  minimumMet: boolean;
  integrityIssues: string[];
}

export interface ManuscriptCitationPlanCoverageFacts {
  planPresent: boolean;
  bucketFacts: ManuscriptCitationPlanBucketCoverageFact[];
  requiredBucketCount: number;
  satisfiedBucketCount: number;
  distinctPlannedCitationKeys: string[];
  distinctPlannedKeysCitedByManuscript: string[];
  allApiMinimumsMet: boolean | null;
  integrityIssues: string[];
}

function normalizeCitationKey(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

// Canonical form for MATCHING only (display keys stay verbatim): case-insensitive
// and tolerant of arXiv version suffixes, so `arxiv_2307_03885v2` (survey-side
// key) and `arxiv_2307_03885` (eprint-derived alias) count as the same citation
// (`canonicalCitationKeyForMatch`, shared with the literature transport projections).

export function buildManuscriptCitationPlanCoverageFacts(
  citationPlan: ResearchCitationPlanEntry[] | undefined,
  citationKeysUsedByManuscript: string[],
  citationKeyAliases?: Record<string, string[]>,
): ManuscriptCitationPlanCoverageFacts {
  const plan = Array.isArray(citationPlan) ? citationPlan : [];
  const citedKeySet = new Set(
    citationKeysUsedByManuscript.map(normalizeCitationKey).filter(Boolean),
  );
  // Absorb equivalence aliases (e.g. eprint-derived arxiv_* forms of the keys the
  // manuscript actually cites). Purely additive: a key that matched before still
  // matches, and an alias can never remove a citation.
  if (citationKeyAliases) {
    for (const citedKey of [...citedKeySet]) {
      for (const alias of citationKeyAliases[citedKey] ?? []) {
        const normalizedAlias = normalizeCitationKey(alias);
        if (normalizedAlias) {
          citedKeySet.add(normalizedAlias);
        }
      }
    }
  }
  const citedCanonicalSet = new Set([...citedKeySet].map(canonicalCitationKeyForMatch));
  const isCited = (key: string): boolean =>
    citedKeySet.has(key) || citedCanonicalSet.has(canonicalCitationKeyForMatch(key));
  const bucketFacts = plan.map((entry): ManuscriptCitationPlanBucketCoverageFact => {
    const assignedCitationKeys = uniqueStrings(
      (entry.references ?? []).map((reference) => normalizeCitationKey(reference.bibtexKey)),
    );
    const assignedReferencesWithoutCitationKeys = uniqueStrings(
      (entry.references ?? [])
        .filter((reference) => !normalizeCitationKey(reference.bibtexKey))
        .map((reference) => reference.title || reference.url || "[unidentified reference]"),
    );
    const declaredMinimumCitationCount = Number.isFinite(entry.minimumCitationCount)
      ? Math.max(0, Math.round(entry.minimumCitationCount))
      : 0;
    const citedAssignedKeys = assignedCitationKeys.filter((key) => isCited(key));
    const integrityIssues = [
      ...(declaredMinimumCitationCount > assignedCitationKeys.length
        ? [
            `API citation minimum ${declaredMinimumCitationCount} exceeds ${assignedCitationKeys.length} assigned keyed reference(s).`,
          ]
        : []),
      ...(assignedReferencesWithoutCitationKeys.length
        ? [
            `${assignedReferencesWithoutCitationKeys.length} assigned reference(s) have no exact bibliography key.`,
          ]
        : []),
    ];
    return {
      bucket: entry.bucket,
      label: entry.label,
      targetSections: entry.targetSections ?? [],
      declaredMinimumCitationCount,
      assignedCitationKeys,
      assignedReferencesWithoutCitationKeys,
      citedAssignedKeys,
      missingAssignedKeys: assignedCitationKeys.filter((key) => !isCited(key)),
      minimumMet:
        integrityIssues.length === 0 &&
        citedAssignedKeys.length >= declaredMinimumCitationCount,
      integrityIssues,
    };
  });
  const distinctPlannedCitationKeys = uniqueStrings(
    bucketFacts.flatMap((entry) => entry.assignedCitationKeys),
  );
  const integrityIssues = uniqueStrings(
    bucketFacts.flatMap((entry) =>
      entry.integrityIssues.map((issue) => `${entry.label || entry.bucket}: ${issue}`),
    ),
  );
  return {
    planPresent: bucketFacts.length > 0,
    bucketFacts,
    requiredBucketCount: bucketFacts.length,
    satisfiedBucketCount: bucketFacts.filter((entry) => entry.minimumMet).length,
    distinctPlannedCitationKeys,
    distinctPlannedKeysCitedByManuscript: distinctPlannedCitationKeys.filter((key) =>
      isCited(key)),
    allApiMinimumsMet:
      bucketFacts.length > 0
        ? bucketFacts.every((entry) => entry.minimumMet) && integrityIssues.length === 0
        : null,
    integrityIssues,
  };
}

// ---------------------------------------------------------------------------------------
// Single-source citation facts (Manuscript Draft precheck, Manuscript Review prompt audit,
// in-transport conjunct validation, and the apply gate all read ONE computation of the same
// tex / staged references.bib / citation plan). Every function below is pure and mechanical:
// key extraction, e-print alias derivation, canonical key equivalence, and counting. No
// function decides scientific relevance or rewrites content.
// ---------------------------------------------------------------------------------------

/** SHA-256 hex identity of the three inputs every citation fact is a function of. */
export interface ManuscriptCitationInputShas {
  tex: string;
  bib: string;
  plan: string;
}

export interface ManuscriptCitationBucketShortfall {
  bucket: string;
  label: string;
  declaredMinimumCitationCount: number;
  citedAssignedKeyCount: number;
  /** max(0, declared minimum - cited assigned keys); 0 when only integrity issues remain. */
  shortfall: number;
  /** Assigned keys the manuscript does not cite and the staged references.bib can resolve. */
  uncitedAssignedKeysInStagedBibliography: string[];
  /** Assigned keys the manuscript does not cite and the staged references.bib cannot resolve. */
  uncitedAssignedKeysAbsentFromStagedBibliography: string[];
  integrityIssues: string[];
}

export const MANUSCRIPT_CITATION_FACTS_SCHEMA_VERSION = "autophysicist-manuscript-citation-facts-v1";

export interface ManuscriptCitationFacts {
  schemaVersion: typeof MANUSCRIPT_CITATION_FACTS_SCHEMA_VERSION;
  inputShas: ManuscriptCitationInputShas;
  /** `\cite{}` keys of the manuscript TeX, unique, in order of first use. */
  citationKeysUsedByManuscript: string[];
  /** Entry keys of the staged references.bib, unique, in order. */
  stagedBibliographyKeys: string[];
  stagedBibKeyCount: number;
  /** Cited keys with no exact entry in the staged references.bib (undefined at compile time). */
  citationKeysMissingFromStagedBibliography: string[];
  /** Staged key -> e-print derived alias keys (`arxiv_<eprint>`), from the staged references.bib. */
  citationKeyAliases: Record<string, string[]>;
  /** Plan coverage measured with the staged-bibliography aliases applied (the gate's facts). */
  coverageFacts: ManuscriptCitationPlanCoverageFacts;
  planPresent: boolean;
  allApiMinimumsMetWithStagedAliases: boolean | null;
  /**
   * False when at least one bucket assigns fewer keys resolvable through the staged
   * references.bib (alias equivalence included) than its declared minimum: the constraint
   * system is contradictory on the engine side and no manuscript revision can satisfy it.
   */
  planSatisfiableWithStagedBibliography: boolean;
  /** One entry per bucket whose alias-aware minimum is not met, in plan order. */
  bucketShortfalls: ManuscriptCitationBucketShortfall[];
  /** Mechanical description of each engine-side bucket contradiction (empty when satisfiable). */
  planContradictions: string[];
}

/**
 * E-print derived aliases of the staged references.bib keys: an entry whose `eprint` field
 * is `2307.03885` (or `hep-lat/0611014`) also answers to `arxiv_2307_03885`
 * (`arxiv_hep_lat_0611014`), the key form the survey-side citation plan uses. The
 * manuscript-facing bibliography may spell the same paper as `Aoki:2006we`; matching by
 * paper identity instead of key spelling is additive only (an exact match keeps matching).
 */
export function buildStagedBibliographyCitationKeyAliases(bibText: string): Record<string, string[]> {
  const aliases: Record<string, string[]> = {};
  for (const entryMatch of bibText.matchAll(
    /@\w+\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=@\w+\s*\{|$)/g,
  )) {
    const bibKey = entryMatch[1];
    const eprintMatch = entryMatch[2].match(/eprint\s*=\s*[{"']\s*([^}"']+?)\s*[}"']/i);
    if (!bibKey || !eprintMatch) {
      continue;
    }
    aliases[bibKey] = [`arxiv_${eprintMatch[1].trim().replace(/[./-]/g, "_")}`];
  }
  return aliases;
}

/**
 * Canonical (case-insensitive, e-print-version-insensitive) forms of every staged
 * references.bib key and of every alias, i.e. the set of paper identities a `\cite{}` can
 * resolve through the staged database.
 */
export function buildStagedBibKeyEquivalence(
  bibText: string,
  citationKeyAliases: Record<string, string[]> = buildStagedBibliographyCitationKeyAliases(bibText),
): Set<string> {
  const equivalence = new Set<string>();
  for (const entryMatch of bibText.matchAll(/@\w+\s*\{\s*([^,\s]+)\s*,/g)) {
    equivalence.add(canonicalCitationKeyForMatch(entryMatch[1]));
  }
  for (const aliasList of Object.values(citationKeyAliases)) {
    for (const alias of aliasList) {
      equivalence.add(canonicalCitationKeyForMatch(alias));
    }
  }
  return equivalence;
}

export function buildManuscriptCitationInputShas(options: {
  manuscriptLatex: string;
  stagedBibText: string;
  citationPlan: ResearchCitationPlanEntry[] | undefined;
}): ManuscriptCitationInputShas {
  return {
    tex: sha256Bytes(options.manuscriptLatex),
    bib: sha256Bytes(options.stagedBibText),
    plan: sha256Bytes(JSON.stringify(options.citationPlan ?? [])),
  };
}

/** `manuscript-review-static-<first 16 hex of SHA-256(texSha + bibSha + planSha)>`. */
export function buildManuscriptReviewArtifactJsonValidationId(
  inputShas: ManuscriptCitationInputShas,
): string {
  return `manuscript-review-static-${sha256Bytes(`${inputShas.tex}${inputShas.bib}${inputShas.plan}`).slice(0, 16)}`;
}

/**
 * The one alias-aware computation of the citation facts from a manuscript TeX, the staged
 * references.bib beside it, and the API-authored citation plan. Deterministic in its three
 * inputs (their SHA-256 identity is returned so a later reader can prove it looked at the
 * same bytes).
 */
export function buildManuscriptCitationFacts(options: {
  manuscriptLatex: string;
  stagedBibText: string;
  citationPlan: ResearchCitationPlanEntry[] | undefined;
}): ManuscriptCitationFacts {
  const citationKeysUsedByManuscript = collectManuscriptCitationKeys(options.manuscriptLatex);
  const stagedBibliographyKeys = collectBibtexKeys(options.stagedBibText);
  const stagedKeySet = new Set(stagedBibliographyKeys);
  const citationKeyAliases = buildStagedBibliographyCitationKeyAliases(options.stagedBibText);
  const equivalence = buildStagedBibKeyEquivalence(options.stagedBibText, citationKeyAliases);
  const coverageFacts = buildManuscriptCitationPlanCoverageFacts(
    options.citationPlan,
    citationKeysUsedByManuscript,
    citationKeyAliases,
  );
  const bucketShortfalls: ManuscriptCitationBucketShortfall[] = [];
  const planContradictions: string[] = [];
  for (const bucket of coverageFacts.bucketFacts) {
    const reachable = bucket.assignedCitationKeys.filter((key) =>
      equivalence.has(canonicalCitationKeyForMatch(key)));
    if (reachable.length < bucket.declaredMinimumCitationCount) {
      planContradictions.push(
        `Citation plan bucket "${bucket.label || bucket.bucket}" (${bucket.bucket}) declares a minimum of ${bucket.declaredMinimumCitationCount} but only ${reachable.length} of its ${bucket.assignedCitationKeys.length} assigned key(s) resolve through the staged references.bib (e-print aliases applied).`,
      );
    }
    if (bucket.minimumMet) {
      continue;
    }
    const uncited = bucket.missingAssignedKeys;
    bucketShortfalls.push({
      bucket: bucket.bucket,
      label: bucket.label,
      declaredMinimumCitationCount: bucket.declaredMinimumCitationCount,
      citedAssignedKeyCount: bucket.citedAssignedKeys.length,
      shortfall: Math.max(0, bucket.declaredMinimumCitationCount - bucket.citedAssignedKeys.length),
      uncitedAssignedKeysInStagedBibliography: uncited.filter((key) =>
        equivalence.has(canonicalCitationKeyForMatch(key))),
      uncitedAssignedKeysAbsentFromStagedBibliography: uncited.filter((key) =>
        !equivalence.has(canonicalCitationKeyForMatch(key))),
      integrityIssues: bucket.integrityIssues,
    });
  }
  return {
    schemaVersion: MANUSCRIPT_CITATION_FACTS_SCHEMA_VERSION,
    inputShas: buildManuscriptCitationInputShas(options),
    citationKeysUsedByManuscript,
    stagedBibliographyKeys,
    stagedBibKeyCount: stagedBibliographyKeys.length,
    citationKeysMissingFromStagedBibliography: citationKeysUsedByManuscript.filter(
      (key) => !stagedKeySet.has(key),
    ),
    citationKeyAliases,
    coverageFacts,
    planPresent: coverageFacts.planPresent,
    allApiMinimumsMetWithStagedAliases: coverageFacts.allApiMinimumsMet,
    planSatisfiableWithStagedBibliography: planContradictions.length === 0,
    bucketShortfalls,
    planContradictions,
  };
}

function describeBucketShortfall(entry: ManuscriptCitationBucketShortfall): string {
  const parts = [
    `"${entry.label || entry.bucket}" (${entry.bucket}): declared minimum ${entry.declaredMinimumCitationCount}, cited assigned keys ${entry.citedAssignedKeyCount}, shortfall ${entry.shortfall}`,
  ];
  if (entry.uncitedAssignedKeysInStagedBibliography.length) {
    parts.push(
      `uncited assigned keys available in the staged references.bib: ${entry.uncitedAssignedKeysInStagedBibliography.join(", ")}`,
    );
  }
  if (entry.uncitedAssignedKeysAbsentFromStagedBibliography.length) {
    parts.push(
      `uncited assigned keys absent from the staged references.bib: ${entry.uncitedAssignedKeysAbsentFromStagedBibliography.join(", ")}`,
    );
  }
  if (entry.integrityIssues.length) {
    parts.push(`plan integrity: ${entry.integrityIssues.join(" ")}`);
  }
  return parts.join("; ");
}

/**
 * Citation conjuncts of the Manuscript Review contract, stated over the artifactJson and the
 * single-source facts: an existing plan forbids `not_applicable`, and `covered` requires the
 * alias-aware minimum of every bucket (plan integrity included). Every defect is listed at
 * once, each bucket with its exact shortfall, so one repair round can answer all of them.
 */
export function collectManuscriptReviewCitationConjunctIssues(
  artifactJson: Record<string, unknown>,
  facts: ManuscriptCitationFacts | undefined,
): string[] {
  if (!facts) {
    return [];
  }
  const issues: string[] = [];
  const status = (typeof artifactJson.citationCoverageStatus === "string"
    ? artifactJson.citationCoverageStatus
    : "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (facts.planPresent && status === "not_applicable") {
    issues.push(
      `citationCoverageStatus cannot be not_applicable: an API-authored citation plan with ${facts.coverageFacts.requiredBucketCount} bucket(s) exists; state covered or incomplete.`,
    );
  }
  if (status === "covered" && facts.planPresent && facts.allApiMinimumsMetWithStagedAliases !== true) {
    const shortfalls = facts.bucketShortfalls.map(describeBucketShortfall);
    issues.push(
      [
        "citationCoverageStatus=covered contradicts the engine-measured citation-plan coverage (bibliographyFacts.citationPlanCoverageFacts.allApiMinimumsMetWithStagedAliases=false; every declared bucket minimum is counted against the staged references.bib with e-print aliases, and the acceptance gate applies the same facts):",
        ...(shortfalls.length ? shortfalls : facts.coverageFacts.integrityIssues),
        "Set citationCoverageStatus=incomplete and route the repair; covered is accepted only when every bucket minimum is met.",
      ].join(" "),
    );
  }
  return issues;
}

/**
 * Mechanical lines the Manuscript Draft precheck records after a compiled draft is
 * accepted: per-bucket shortfalls (counts and the assigned keys the staged references.bib
 * can resolve) and cited keys the staged database cannot resolve. `revisionLines` justify
 * at most one engine-requested revision; `contradictionLines` describe an engine-side plan /
 * staged-bibliography contradiction that no revision can satisfy (no revision is spent).
 */
export function buildManuscriptDraftCitationPrecheckLines(
  facts: ManuscriptCitationFacts,
): { revisionLines: string[]; contradictionLines: string[] } {
  if (!facts.planSatisfiableWithStagedBibliography) {
    return { revisionLines: [], contradictionLines: [...facts.planContradictions] };
  }
  const revisionLines = facts.bucketShortfalls.map(
    (entry) => `Citation plan shortfall (engine-measured against the staged references.bib): ${describeBucketShortfall(entry)}.`,
  );
  if (facts.citationKeysMissingFromStagedBibliography.length) {
    revisionLines.push(
      `Cited keys absent from the staged references.bib (undefined citations at compile time; cite only staged keys): ${facts.citationKeysMissingFromStagedBibliography.join(", ")}.`,
    );
  }
  return { revisionLines, contradictionLines: [] };
}

function sha256Bytes(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function displayPath(workspacePath: string, filePath: string): string {
  const relative = path.relative(workspacePath, filePath);
  if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
    return relative.replace(/\\/g, "/");
  }
  return filePath.replace(/\\/g, "/");
}

async function readOptionalText(filePath: string): Promise<string> {
  return fs.readFile(filePath, "utf8").catch(() => "");
}

async function fileFact(workspacePath: string, filePath: string): Promise<ManuscriptReviewFileFact> {
  try {
    const bytes = await fs.readFile(filePath);
    return {
      path: displayPath(workspacePath, filePath),
      exists: true,
      byteSize: bytes.byteLength,
      sha256: sha256Bytes(bytes),
    };
  } catch {
    return {
      path: displayPath(workspacePath, filePath),
      exists: false,
    };
  }
}

async function resolveIncludedGraphicFact(
  workspacePath: string,
  manuscriptDirectory: string,
  declaredPath: string,
): Promise<{
  declaredPath: string;
  resolvedPath?: string;
  exists: boolean;
  byteSize?: number;
  sha256?: string;
}> {
  const normalizedDeclaredPath = declaredPath.trim();
  const basePath = path.isAbsolute(normalizedDeclaredPath)
    ? normalizedDeclaredPath
    : path.resolve(manuscriptDirectory, normalizedDeclaredPath);
  const candidates = path.extname(basePath)
    ? [basePath]
    : [basePath, ...[".pdf", ".png", ".jpg", ".jpeg", ".eps"].map((extension) => `${basePath}${extension}`)];
  for (const candidate of candidates) {
    const fact = await fileFact(workspacePath, candidate);
    if (fact.exists) {
      return {
        declaredPath: normalizedDeclaredPath,
        resolvedPath: fact.path,
        exists: true,
        byteSize: fact.byteSize,
        sha256: fact.sha256,
      };
    }
  }
  return {
    declaredPath: normalizedDeclaredPath,
    exists: false,
  };
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function collectLatexMacroArguments(latex: string, macroName: string): string[] {
  const argumentsFound: string[] = [];
  const macroPattern = new RegExp(`\\\\${macroName}\\s*\\{`, "g");
  for (let match = macroPattern.exec(latex); match; match = macroPattern.exec(latex)) {
    const openingBraceIndex = macroPattern.lastIndex - 1;
    let depth = 1;
    let cursor = openingBraceIndex + 1;
    while (cursor < latex.length && depth > 0) {
      if (latex[cursor] === "{" && latex[cursor - 1] !== "\\") {
        depth += 1;
      } else if (latex[cursor] === "}" && latex[cursor - 1] !== "\\") {
        depth -= 1;
      }
      cursor += 1;
    }
    if (depth === 0) {
      argumentsFound.push(latex.slice(openingBraceIndex + 1, cursor - 1).trim());
      macroPattern.lastIndex = cursor;
    }
  }
  return argumentsFound;
}

function normalizeOrcidIdentifier(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\/orcid\.org\//i, "")
    .replace(/^ORCID\s*:?\s*/i, "")
    .toUpperCase();
}

export function collectManuscriptLatexLogFacts(logText: string): ManuscriptLatexLogFacts {
  const normalized = logText.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const undefinedCitationKeys = uniqueStrings(
    Array.from(
      normalized.matchAll(/Citation [`']([^`']+)[`'][^\r\n]*undefined/gi),
      (match) => match[1] ?? "",
    ),
  );
  const overfullHBoxes = Array.from(
    normalized.matchAll(/Overfull \\hbox \(([0-9]+(?:\.[0-9]+)?)pt too wide\)([^\r\n]*)/g),
    (match) => ({
      widthPt: Number(match[1]),
      location: (match[2] ?? "").trim(),
    }),
  );
  const overfullVBoxes = Array.from(
    normalized.matchAll(/Overfull \\vbox \(([0-9]+(?:\.[0-9]+)?)pt too high\)([^\r\n]*)/g),
    (match) => ({
      heightPt: Number(match[1]),
      location: (match[2] ?? "").trim(),
    }),
  );
  const latexErrors = uniqueStrings(
    lines.filter((line) => /^!\s*(?:LaTeX|Package|Emergency stop|Undefined control sequence)/i.test(line.trim())),
  );
  const warningLines = uniqueStrings(
    lines.filter((line) => /(?:LaTeX|Package)\s+\S*\s*Warning:|LaTeX Warning:/i.test(line)),
  );

  return {
    latexErrors,
    undefinedCitationKeys,
    hasUndefinedReferences:
      /There were undefined references|Rerun to get cross-references right/i.test(normalized),
    overfullHBoxes,
    overfullVBoxes,
    underfullHBoxCount: (normalized.match(/Underfull \\hbox/g) ?? []).length,
    underfullVBoxCount: (normalized.match(/Underfull \\vbox/g) ?? []).length,
    warningLines,
  };
}

export function collectManuscriptCitationKeys(latex: string): string[] {
  const keys: string[] = [];
  for (const match of latex.matchAll(/\\cite\w*\s*(?:\[[^\]]*\]\s*)*\{([^}]+)\}/g)) {
    keys.push(...(match[1] ?? "").split(",").map((entry) => entry.trim()));
  }
  return uniqueStrings(keys);
}

export function collectBibtexKeys(bibtex: string): string[] {
  return uniqueStrings(
    Array.from(
      bibtex.matchAll(/^\s*@[A-Za-z]+\s*\{\s*([^,\s]+)\s*,/gm),
      (match) => match[1] ?? "",
    ),
  );
}

export function buildManuscriptJsonHandoff(
  rawJson: string,
  completeLatex: string,
  manuscriptTexPath: string,
): string {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  const paper =
    parsed.paper && typeof parsed.paper === "object" && !Array.isArray(parsed.paper)
      ? parsed.paper as Record<string, unknown>
      : undefined;
  if (paper && typeof paper.latex === "string") {
    const embeddedLatex = paper.latex;
    delete paper.latex;
    paper.latexTransport = {
      suppliedSeparately: true,
      sourcePath: manuscriptTexPath.replace(/\\/g, "/"),
      characterCount: completeLatex.length,
      sha256: sha256Bytes(completeLatex),
      embeddedCopyMatchedSeparateArtifact: embeddedLatex === completeLatex,
      note:
        "The complete API-authored manuscript LaTeX is supplied as a separate immutable artifact. " +
        "This handoff removes only its duplicate transport copy and does not alter scientific JSON.",
    };
  }
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

/**
 * Transport handoff of a record that carries an embedded JSON-string copy of itself (e.g.
 * a Derivation Review whose `reviewText` is the structured review serialized again). Each
 * candidate field that parses to a JSON object is removed and split per key: entries
 * byte-semantically identical to the top-level field of the same name are dropped, and
 * every other entry (a field the API authored only inside the copy, or with a different
 * value there) is carried verbatim under `apiAuthoredReviewFieldsNotInRecord`. A field
 * that is not a JSON object stays exactly as written. `transportDeduplication` records
 * the source path, the record's SHA-256, and what was dropped or carried.
 */
export function buildEmbeddedJsonTransportHandoff(
  rawJson: string,
  sourcePath: string,
  candidateFields: string[],
): { content: string; removedFields: string[]; carriedKeys: string[]; sourceSha256: string } {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  const sourceSha256 = sha256Bytes(rawJson);
  const removedFields: string[] = [];
  const carriedKeys: string[] = [];
  const removedFieldFacts: Array<{
    field: string;
    characterCount: number;
    sha256: string;
    embeddedKeys: string[];
    duplicateKeys: string[];
    carriedKeys: string[];
  }> = [];
  let carried: Record<string, unknown> | undefined;

  for (const field of candidateFields) {
    const rawEmbedded = parsed[field];
    if (typeof rawEmbedded !== "string" || !rawEmbedded.trim()) {
      continue;
    }
    const split = splitEmbeddedJsonCopy(parsed, field);
    if (!split) {
      continue;
    }
    delete parsed[field];
    removedFields.push(field);
    const fieldCarriedKeys = Object.keys(split.carried);
    if (fieldCarriedKeys.length) {
      carried = { ...(carried ?? {}), ...split.carried };
      for (const key of fieldCarriedKeys) {
        if (!carriedKeys.includes(key)) {
          carriedKeys.push(key);
        }
      }
    }
    removedFieldFacts.push({
      field,
      characterCount: rawEmbedded.length,
      sha256: sha256Bytes(rawEmbedded),
      embeddedKeys: Object.keys(split.embedded),
      duplicateKeys: split.duplicateKeys,
      carriedKeys: fieldCarriedKeys,
    });
  }

  if (carried) {
    parsed[API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY] = carried;
  }
  if (removedFields.length) {
    parsed.transportDeduplication = {
      sourcePath: sourcePath.replace(/\\/g, "/"),
      sourceSha256,
      removedExactEmbeddedCopies: removedFieldFacts,
      note:
        "Local transport removed only embedded JSON-string copies of this record, split per key: entries byte-semantically identical to the top-level field of the same name were dropped, and every other entry was carried verbatim under " +
        `${API_AUTHORED_REVIEW_FIELDS_NOT_IN_RECORD_KEY}. No scientific field was rewritten.`,
    };
  }
  return {
    content: `${JSON.stringify(parsed, null, 2)}\n`,
    removedFields,
    carriedKeys,
    sourceSha256,
  };
}

async function inspectManuscriptPdf(options: {
  workspacePath: string;
  pdfPath: string;
  previewDirectory: string;
}): Promise<{
  parseStatus: "parsed_with_previews" | "parsed_without_complete_previews" | "unreadable";
  pageCount?: number;
  pages: ManuscriptReviewPageMetric[];
  issue?: string;
}> {
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(options.pdfPath);
  } catch (error) {
    return {
      parseStatus: "unreadable",
      pages: [],
      issue: `Compiled manuscript PDF could not be read: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  try {
    const info = await parser.getInfo();
    const rawPages: Array<Omit<ManuscriptReviewPageMetric, "textDensityRelativeToMostPopulatedPage">> = [];
    let completePreviews = true;
    await fs.mkdir(options.previewDirectory, { recursive: true });

    for (let page = 1; page <= info.total; page += 1) {
      const textResult = await parser.getText({ partial: [page], pageJoiner: "", lineEnforce: true });
      const normalizedText = textResult.text.replace(/\s+/g, " ").trim();
      const metric: Omit<ManuscriptReviewPageMetric, "textDensityRelativeToMostPopulatedPage"> = {
        page,
        extractedTextCharacters: normalizedText.length,
        extractedWordCount: normalizedText ? normalizedText.split(/\s+/).length : 0,
        compiledReadingOrderText: normalizedText,
      };
      try {
        const screenshot = await parser.getScreenshot({
          partial: [page],
          desiredWidth: 1_600,
          imageBuffer: true,
          imageDataUrl: false,
        });
        const renderedPage = screenshot.pages[0];
        if (!renderedPage?.data?.length) {
          completePreviews = false;
          metric.previewIssue = "No image buffer was returned for this page.";
        } else {
          const previewPath = path.join(
            options.previewDirectory,
            `page-${String(page).padStart(3, "0")}.png`,
          );
          await fs.writeFile(previewPath, renderedPage.data);
          metric.previewPath = displayPath(options.workspacePath, previewPath);
          metric.previewWidth = renderedPage.width;
          metric.previewHeight = renderedPage.height;
          metric.previewSha256 = sha256Bytes(renderedPage.data);
        }
      } catch (error) {
        completePreviews = false;
        metric.previewIssue =
          `Preview rendering failed: ${error instanceof Error ? error.message : String(error)}`;
      }
      rawPages.push(metric);
    }

    const maximumTextCharacters = Math.max(
      1,
      ...rawPages.map((entry) => entry.extractedTextCharacters),
    );
    return {
      parseStatus: completePreviews ? "parsed_with_previews" : "parsed_without_complete_previews",
      pageCount: info.total,
      pages: rawPages.map((entry) => ({
        ...entry,
        textDensityRelativeToMostPopulatedPage:
          Math.round((entry.extractedTextCharacters / maximumTextCharacters) * 10_000) / 10_000,
      })),
    };
  } catch (error) {
    return {
      parseStatus: "unreadable",
      pages: [],
      issue: `Compiled manuscript PDF parsing failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

async function sha256OfFile(filePath: string): Promise<string> {
  try {
    return sha256Bytes(await fs.readFile(filePath));
  } catch {
    return "";
  }
}

function omitPageTextFromAudit(compileAudit: Record<string, unknown>, compileAuditPath: string): Record<string, unknown> {
  const rendered = compileAudit.renderedPdfFacts;
  if (!rendered || typeof rendered !== "object" || Array.isArray(rendered)) {
    return compileAudit;
  }
  const renderedRecord = rendered as Record<string, unknown>;
  const pages = Array.isArray(renderedRecord.pages) ? renderedRecord.pages : [];
  return {
    ...compileAudit,
    renderedPdfFacts: {
      ...renderedRecord,
      pages: pages.map((page) => {
        if (!page || typeof page !== "object" || Array.isArray(page)) {
          return page;
        }
        const rest = { ...page as Record<string, unknown> };
        delete rest.compiledReadingOrderText;
        return rest;
      }),
      pageTextTransport:
        `compiledReadingOrderText is omitted from this call's copy of the audit; the complete per-page text stays on disk at ${compileAuditPath}. ` +
        "Page counts, character/word counts, density, and preview facts are unchanged.",
    },
  };
}

export async function buildManuscriptReviewEvidenceBundle(options: {
  workspacePath: string;
  manuscriptTexPath: string;
  manuscriptJsonPath: string;
  manuscriptPdfPath: string;
  outputDirectory: string;
  derivationReviewJsonPath?: string;
  authors?: AuthorProfile[];
  citationPlan?: ResearchCitationPlanEntry[];
  /**
   * An earlier audit of the same manuscript (e.g. the Manuscript Review input audit when
   * Journal-Fit Review runs). When its recorded input identity equals this call's, the PDF
   * inspection (page text, previews) is reused instead of parsed again; any difference
   * re-parses.
   */
  reuseAuditFrom?: { compileAuditPath: string };
  /**
   * Prompt-side projection of the returned `compileAuditJson` only: with `omitPageText`
   * the per-page reading-order text is removed from the call copy (the disk audit keeps
   * it); AP_MANUSCRIPT_AUDIT_PAGE_TEXT=1 restores it.
   */
  promptProjection?: { omitPageText?: boolean };
  /** PDF inspector override (tests); defaults to the pdf-parse inspection. */
  pdfInspector?: ManuscriptPdfInspector;
}): Promise<ManuscriptReviewEvidenceBundle> {
  const manuscriptDirectory = path.dirname(options.manuscriptTexPath);
  const manuscriptStem = path.basename(
    options.manuscriptTexPath,
    path.extname(options.manuscriptTexPath),
  );
  const compiledBibliographyPath = path.join(manuscriptDirectory, "references.bib");
  const compiledBblPath = path.join(manuscriptDirectory, `${manuscriptStem}.bbl`);
  const compileLogPath = path.join(manuscriptDirectory, `${manuscriptStem}.log`);
  const previewDirectory = path.join(options.outputDirectory, "render-previews");
  const manuscriptJsonHandoffPath = path.join(
    options.outputDirectory,
    "manuscript-draft-handoff.json",
  );
  const compileAuditPath = path.join(
    options.outputDirectory,
    "manuscript-compile-render-audit.json",
  );
  const derivationReviewJsonHandoffPath = options.derivationReviewJsonPath
    ? path.join(options.outputDirectory, "derivation-review-handoff.json")
    : undefined;

  const [
    manuscriptLatex,
    rawManuscriptJson,
    compiledBibliography,
    compiledBbl,
    compileLog,
  ] = await Promise.all([
    readOptionalText(options.manuscriptTexPath),
    readOptionalText(options.manuscriptJsonPath),
    readOptionalText(compiledBibliographyPath),
    readOptionalText(compiledBblPath),
    readOptionalText(compileLogPath),
  ]);
  if (!manuscriptLatex) {
    throw new Error("Manuscript Review requires the complete compiled Manuscript Draft TeX.");
  }
  if (!rawManuscriptJson) {
    throw new Error("Manuscript Review requires the Manuscript Draft JSON authority.");
  }

  const manuscriptJsonHandoff = buildManuscriptJsonHandoff(
    rawManuscriptJson,
    manuscriptLatex,
    displayPath(options.workspacePath, options.manuscriptTexPath),
  );
  const citationKeys = collectManuscriptCitationKeys(manuscriptLatex);
  const bibliographyKeys = collectBibtexKeys(compiledBibliography);
  const bibliographyKeySet = new Set(bibliographyKeys);
  const exactCitationPlanCoverageFacts = buildManuscriptCitationPlanCoverageFacts(
    options.citationPlan,
    citationKeys,
  );
  // The one alias-aware computation from the same tex / staged references.bib / plan. The
  // audit keeps every legacy exact-key field and APPENDS the alias-aware verdicts the
  // acceptance gate applies, the staged key count, the engine-side satisfiability fact, and
  // the input SHA-256 identity, so the prompt facts and the gate facts are one object.
  const citationFacts = buildManuscriptCitationFacts({
    manuscriptLatex,
    stagedBibText: compiledBibliography,
    citationPlan: options.citationPlan,
  });
  const citationPlanCoverageFacts = {
    ...exactCitationPlanCoverageFacts,
    bucketFacts: exactCitationPlanCoverageFacts.bucketFacts.map((bucket, index) => ({
      ...bucket,
      minimumMetWithStagedAliases:
        citationFacts.coverageFacts.bucketFacts[index]?.minimumMet ?? bucket.minimumMet,
    })),
    allApiMinimumsMetWithStagedAliases: citationFacts.allApiMinimumsMetWithStagedAliases,
    stagedBibKeyCount: citationFacts.stagedBibKeyCount,
    planSatisfiableWithStagedBibliography: citationFacts.planSatisfiableWithStagedBibliography,
    inputShas: citationFacts.inputShas,
  };
  const logFacts = collectManuscriptLatexLogFacts(compileLog);
  const compiledBblCitationKeys = collectBblCitationKeys(compiledBbl);
  // Identity of every input the audit is a function of. An earlier audit whose recorded
  // identity equals this one was computed from byte-identical inputs, so its PDF inspection
  // (the only expensive, non-deterministic-in-time step) is reused rather than repeated.
  const inputIdentity: ManuscriptReviewAuditInputIdentity = {
    schemaVersion: "autophysicist-manuscript-review-audit-input-identity-v1",
    manuscriptTexSha256: sha256Bytes(manuscriptLatex),
    manuscriptJsonSha256: sha256Bytes(rawManuscriptJson),
    manuscriptPdfSha256: await sha256OfFile(options.manuscriptPdfPath),
    compiledBibliographySha256: sha256Bytes(compiledBibliography),
    compiledBblSha256: sha256Bytes(compiledBbl),
    compileLogSha256: sha256Bytes(compileLog),
    derivationReviewSha256: options.derivationReviewJsonPath
      ? await sha256OfFile(options.derivationReviewJsonPath)
      : "",
    citationPlanSha256: sha256Bytes(JSON.stringify(options.citationPlan ?? [])),
    authorsSha256: sha256Bytes(JSON.stringify(options.authors ?? [])),
  };
  let reusedCompileAuditPath: string | undefined;
  let pdfInspection: ManuscriptPdfInspection | undefined;
  if (options.reuseAuditFrom?.compileAuditPath) {
    const priorAuditText = await readOptionalText(options.reuseAuditFrom.compileAuditPath);
    if (priorAuditText) {
      try {
        const priorAudit = JSON.parse(priorAuditText) as Record<string, unknown>;
        const priorIdentity = priorAudit.inputIdentity;
        const priorRendered = priorAudit.renderedPdfFacts as Record<string, unknown> | undefined;
        if (
          priorIdentity &&
          JSON.stringify(priorIdentity) === JSON.stringify(inputIdentity) &&
          priorRendered &&
          typeof priorRendered.parseStatus === "string" &&
          Array.isArray(priorRendered.pages)
        ) {
          pdfInspection = {
            parseStatus: priorRendered.parseStatus as ManuscriptPdfInspection["parseStatus"],
            pageCount: typeof priorRendered.pageCount === "number" ? priorRendered.pageCount : undefined,
            pages: priorRendered.pages as ManuscriptReviewPageMetric[],
            issue: typeof priorRendered.issue === "string" ? priorRendered.issue : undefined,
          };
          reusedCompileAuditPath = displayPath(options.workspacePath, options.reuseAuditFrom.compileAuditPath);
        }
      } catch {
        // An unreadable prior audit simply re-parses the PDF below.
      }
    }
  }
  if (!pdfInspection) {
    pdfInspection = await (options.pdfInspector ?? inspectManuscriptPdf)({
      workspacePath: options.workspacePath,
      pdfPath: options.manuscriptPdfPath,
      previewDirectory,
    });
  }
  const includedGraphics = uniqueStrings(
    Array.from(
      manuscriptLatex.matchAll(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g),
      (match) => match[1] ?? "",
    ),
  );
  const includedGraphicFacts = await Promise.all(
    includedGraphics.map((declaredPath) =>
      resolveIncludedGraphicFact(
        options.workspacePath,
        manuscriptDirectory,
        declaredPath,
      )),
  );
  const configuredAuthors = options.authors ?? [];
  const placeholderMatches = uniqueStrings(
    Array.from(
      manuscriptLatex.matchAll(
        /\b(?:TODO|TBD|PLACEHOLDER|YOUR\s+NAME|AUTHOR\s+NAME|NOT\s+RECORDED|UNKNOWN)\b/gi,
      ),
      (match) => match[0] ?? "",
    ),
  );
  const manuscriptAuthorMacros = collectLatexMacroArguments(manuscriptLatex, "author");
  const manuscriptEmailMacros = collectLatexMacroArguments(manuscriptLatex, "email");
  const manuscriptAffiliationMacros = collectLatexMacroArguments(manuscriptLatex, "affiliation");
  const manuscriptThanksMacros = collectLatexMacroArguments(manuscriptLatex, "thanks");
  const configuredOrcidIdentifiers = uniqueStrings(
    configuredAuthors.map((author) => normalizeOrcidIdentifier(author.orcid)),
  );
  const manuscriptOrcidLinkIdentifiers = uniqueStrings(
    Array.from(
      manuscriptLatex.matchAll(/\\orcidlink\s*\{([^}]+)\}/g),
      (match) => normalizeOrcidIdentifier(match[1] ?? ""),
    ),
  );
  const authorDeclarationOrcidLinkIdentifiers = uniqueStrings(
    manuscriptAuthorMacros.flatMap((authorDeclaration) =>
      Array.from(
        authorDeclaration.matchAll(/\\orcidlink\s*\{([^}]+)\}/g),
        (match) => normalizeOrcidIdentifier(match[1] ?? ""),
      )),
  );
  const manuscriptBareOrcidUrlIdentifiers = uniqueStrings(
    Array.from(
      manuscriptLatex.matchAll(/https?:\/\/orcid\.org\/([0-9Xx-]+)/g),
      (match) => normalizeOrcidIdentifier(match[1] ?? ""),
    ),
  );
  const manuscriptEmailMacrosContainingOrcid = manuscriptEmailMacros.filter((entry) =>
    /(?:\bORCID\b|orcid\.org)/i.test(entry));
  const manuscriptThanksMacrosContainingOrcid = manuscriptThanksMacros.filter((entry) =>
    /(?:\bORCID\b|orcid\.org)/i.test(entry));
  const manuscriptOrcidLinkPackageLoaded =
    /\\usepackage(?:\[[^\]]*\])?\{[^}]*\borcidlink\b[^}]*\}/i.test(manuscriptLatex);
  const hasAcknowledgmentsBlock =
    /\\begin\{acknowledgments\}|\\section\*?\{Acknowledg(?:e)?ments\}|\\acknowledgments\b/i.test(
      manuscriptLatex,
    );

  await fs.mkdir(options.outputDirectory, { recursive: true });
  await fs.writeFile(manuscriptJsonHandoffPath, manuscriptJsonHandoff, "utf8");
  let derivationReviewJsonHandoff: string | undefined;
  if (options.derivationReviewJsonPath && derivationReviewJsonHandoffPath) {
    const rawDerivationReviewJson = await readOptionalText(options.derivationReviewJsonPath);
    if (rawDerivationReviewJson) {
      const handoff = buildEmbeddedJsonTransportHandoff(
        rawDerivationReviewJson,
        displayPath(options.workspacePath, options.derivationReviewJsonPath),
        ["reviewText"],
      );
      derivationReviewJsonHandoff = handoff.content;
      await fs.writeFile(
        derivationReviewJsonHandoffPath,
        derivationReviewJsonHandoff,
        "utf8",
      );
    }
  }

  const compileAudit = {
    schemaVersion: "autophysicist-manuscript-review-evidence-v1",
    generatedAt: new Date().toISOString(),
    localRole:
      "Local code recorded compile, bibliography, PDF parsing, page-text, preview, path, size, and hash facts only. " +
      "It did not judge scientific correctness, figure meaning, novelty, or journal readiness.",
    manuscriptArtifacts: {
      tex: await fileFact(options.workspacePath, options.manuscriptTexPath),
      json: await fileFact(options.workspacePath, options.manuscriptJsonPath),
      jsonHandoff: await fileFact(options.workspacePath, manuscriptJsonHandoffPath),
      pdf: await fileFact(options.workspacePath, options.manuscriptPdfPath),
      compiledBibliography: await fileFact(options.workspacePath, compiledBibliographyPath),
      compiledBbl: await fileFact(options.workspacePath, compiledBblPath),
      compileLog: await fileFact(options.workspacePath, compileLogPath),
    },
    compileFacts: {
      readablePdfAvailable: pdfInspection.parseStatus !== "unreadable",
      ...logFacts,
    },
    bibliographyFacts: {
      citationKeysUsedByManuscript: citationKeys,
      compiledBibliographyKeys: bibliographyKeys,
      citationKeysMissingFromCompiledBibliography: citationKeys.filter(
        (key) => !bibliographyKeySet.has(key),
      ),
      compiledBblItemCount: (compiledBbl.match(/\\bibitem\b/g) ?? []).length,
      exactCompiledBibliographySuppliedSeparately: Boolean(compiledBibliography),
      exactCompiledBblSuppliedSeparately: Boolean(compiledBbl),
      citationPlanCoverageFacts,
    },
    graphicsFacts: {
      includedGraphics,
      includedGraphicsCount: includedGraphics.length,
      includedGraphicFacts,
      missingIncludedGraphics: includedGraphicFacts
        .filter((entry) => !entry.exists)
        .map((entry) => entry.declaredPath),
    },
    preSubmissionMechanicalFacts: {
      configuredAuthorCount: configuredAuthors.length,
      configuredAuthors: configuredAuthors.map((author, index) => ({
        index: index + 1,
        namePresent: Boolean(author.name.trim()),
        emailPresent: Boolean(author.email.trim()),
        affiliationPresent: Boolean(author.affiliation.trim()),
        addressPresent: Boolean(author.address.trim()),
        orcidPresent: Boolean(author.orcid.trim()),
        acknowledgmentsPresent: Boolean(author.fund.trim()),
      })),
      manuscriptAuthorMacroCount: manuscriptAuthorMacros.length,
      emptyManuscriptAuthorMacroCount: manuscriptAuthorMacros.filter((entry) => !entry).length,
      manuscriptEmailMacroCount: manuscriptEmailMacros.length,
      emptyManuscriptEmailMacroCount: manuscriptEmailMacros.filter((entry) => !entry).length,
      manuscriptAffiliationMacroCount: manuscriptAffiliationMacros.length,
      emptyManuscriptAffiliationMacroCount: manuscriptAffiliationMacros.filter((entry) => !entry).length,
      configuredAcknowledgmentsCount: configuredAuthors.filter((author) => Boolean(author.fund.trim())).length,
      manuscriptAcknowledgmentsBlockPresent: hasAcknowledgmentsBlock,
      configuredOrcidIdentifiers,
      manuscriptOrcidLinkPackageLoaded,
      manuscriptOrcidLinkIdentifiers,
      authorDeclarationOrcidLinkIdentifiers,
      manuscriptBareOrcidUrlIdentifiers,
      manuscriptEmailMacrosContainingOrcid,
      manuscriptThanksMacrosContainingOrcid,
      placeholderTokensFound: placeholderMatches,
      localInterpretation:
        "These are mechanical presence, path, macro-placement, and syntax facts only. The reviewing API decides whether any absence or mismatch is required, acceptable, or submission-blocking for the target manuscript.",
    },
    renderedPdfFacts: {
      ...pdfInspection,
      ...(reusedCompileAuditPath
        ? {
            reusedFromAuditPath: reusedCompileAuditPath,
            reuseBasis:
              "The recorded inputIdentity of that audit equals this call's (byte-identical manuscript, PDF, bibliography, log, review, plan, and author inputs), so its PDF inspection was reused instead of parsed again.",
          }
        : {}),
      previewTransport: "local_preview_files_available_for_optional_api_attachment",
      visualInspectionAuthority:
        "Every preview remains available for operator inspection. Model requests are text-only, so API review must keep direct visual readiness unresolved.",
    },
    inputIdentity,
  };
  const compileAuditJson = `${JSON.stringify(compileAudit, null, 2)}\n`;
  await fs.writeFile(compileAuditPath, compileAuditJson, "utf8");
  const omitPageText =
    options.promptProjection?.omitPageText === true && !isManuscriptAuditPageTextTransportForced();
  const compileAuditJsonForCall = omitPageText
    ? `${JSON.stringify(omitPageTextFromAudit(compileAudit, displayPath(options.workspacePath, compileAuditPath)), null, 2)}\n`
    : compileAuditJson;

  return {
    manuscriptJsonHandoff,
    manuscriptJsonHandoffPath,
    compiledBibliography,
    compiledBibliographyPath: compiledBibliography ? compiledBibliographyPath : undefined,
    compiledBbl,
    compiledBblPath: compiledBbl ? compiledBblPath : undefined,
    compileAuditJson: compileAuditJsonForCall,
    compileAuditPath,
    derivationReviewJsonHandoff,
    derivationReviewJsonHandoffPath: derivationReviewJsonHandoff
      ? derivationReviewJsonHandoffPath
      : undefined,
    pagePreviewFiles: pdfInspection.pages
      .map((page) => page.previewPath)
      .filter((previewPath): previewPath is string => Boolean(previewPath)),
    citationKeysUsedByManuscript: citationKeys,
    compiledBblCitationKeys,
    reusedCompileAuditPath,
    citationFacts,
  };
}
