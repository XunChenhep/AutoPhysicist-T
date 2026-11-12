import type {
  ResearchClaimEvidenceContract,
  ResearchDataAutoAcquisitionArtifact,
  ResearchDataNeedCheckArtifact,
  ResearchDataNeedItem,
  ResearchExternalDataManifest,
} from "../types.js";

export type DataAutoAcquisitionQueryOrigin =
  | "contracted_novelty_obligation"
  | "direct_identifier"
  | "derived_scholarly"
  | "derived_numerical"
  | "derived_source";

export interface DataAutoAcquisitionSearchQuery {
  query: string;
  origin: DataAutoAcquisitionQueryOrigin;
  obligationIds: string[];
}

export interface DataAutoAcquisitionQueryPlanEntry {
  dataNeedId: string;
  label: string;
  role: ResearchDataNeedItem["role"];
  inputKind: ResearchDataNeedItem["inputKind"];
  provenanceClass: ResearchDataNeedItem["provenanceClass"];
  upstreamStatus: ResearchDataNeedItem["status"];
  requiredForClaimIds: string[];
  requiredEvidenceIds: string[];
  exactQueries: DataAutoAcquisitionSearchQuery[];
  matchedNoveltyObligations: Array<{
    id: string;
    limitation: string;
    requiredAction: string;
    validationStage: string;
    claimConstraint: string;
    evidenceIds: string[];
  }>;
}

export interface DataAutoAcquisitionHandoff {
  schemaVersion: "autophysicist-data-auto-acquisition-handoff-v1";
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  activeTargetTitle: string;
  activeTargetSummary: string;
  externalDataAcquisition: "on" | "off";
  sourceDataNeedCheckId: string;
  requirementIdentity: Array<{
    dataNeedId: string;
    label: string;
    role: ResearchDataNeedItem["role"];
    inputKind: ResearchDataNeedItem["inputKind"];
    provenanceClass: ResearchDataNeedItem["provenanceClass"];
    upstreamStatus: ResearchDataNeedItem["status"];
    requiredForClaimIds: string[];
    requiredEvidenceIds: string[];
  }>;
  linkedClaims: ResearchClaimEvidenceContract["allowedClaims"];
  linkedEvidenceRequirements: ResearchClaimEvidenceContract["evidenceRequirements"];
  queryPlan: DataAutoAcquisitionQueryPlanEntry[];
}

/**
 * The downloader must use the exact locator selected by the API. In
 * particular, it must not silently replace an arXiv PDF with an e-print
 * archive or vice versa; Data Intake Validation owns the consequence of the
 * selected representation.
 */
export function preserveApiSelectedDownloadUrl(sourceUrl: string): string {
  return sourceUrl;
}

// Shape of a provider metadata or search query endpoint: such a URL returns a
// record listing rather than the document bytes, so it is a discovery aid and
// never a full-text payload locator. The lists are deliberately minimal (last
// path segment `query`/`search`, or a `search_query`/`id_list` parameter) to
// avoid rejecting legitimate payload URLs.
const PROVIDER_QUERY_ENDPOINT_PATH_SEGMENTS = new Set(["query", "search"]);
const PROVIDER_QUERY_ENDPOINT_PARAMETERS = new Set(["search_query", "id_list"]);

function isProviderMetadataOrSearchQueryEndpoint(parsed: URL, pathname: string): boolean {
  const segments = pathname.split("/").filter(Boolean);
  const lastSegment = segments[segments.length - 1] ?? "";
  if (PROVIDER_QUERY_ENDPOINT_PATH_SEGMENTS.has(lastSegment)) {
    return true;
  }
  for (const key of parsed.searchParams.keys()) {
    if (PROVIDER_QUERY_ENDPOINT_PARAMETERS.has(key.toLowerCase())) {
      return true;
    }
  }
  return false;
}

/**
 * A scholarly source selected for the post-response downloader must point at
 * an exact transport payload. DOI resolvers and abstract pages are useful
 * discovery records, but they are landing pages rather than full-text
 * locators. The payload may be HTML, an archive, or a PDF, so a filename
 * extension is deliberately not required. Provider metadata/search query
 * endpoints are rejected by shape as well (see
 * isProviderMetadataOrSearchQueryEndpoint).
 */
export function isDirectHttpsScholarlyFullTextUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    const hostname = parsed.hostname.toLowerCase().replace(/\.$/u, "");
    const pathname = parsed.pathname.toLowerCase();
    return parsed.protocol === "https:"
      && hostname !== "doi.org"
      && hostname !== "dx.doi.org"
      && !/(?:^|\/)abs(?:\/|$)/u.test(pathname)
      && !isProviderMetadataOrSearchQueryEndpoint(parsed, pathname);
  } catch {
    return false;
  }
}

export type ExternalDataTextRepresentationKind =
  | "arxiv_source_bundle"
  | "pdf_text";

/**
 * Classifies only mechanically identifiable payload representations. PDF
 * magic/content type/URL wins before arXiv source hints so an arXiv PDF can
 * never be decoded as a TeX archive merely because sourceType is `arxiv`.
 */
export function classifyExternalDataTextRepresentation(options: {
  sourceType: string;
  bytes: Uint8Array;
  resolvedUrl: string;
  contentType: string;
}): ExternalDataTextRepresentationKind | undefined {
  const contentType = options.contentType.toLowerCase();
  const resolvedUrl = options.resolvedUrl.toLowerCase();
  const isPdf = (
    options.bytes.length >= 5
    && options.bytes[0] === 0x25
    && options.bytes[1] === 0x50
    && options.bytes[2] === 0x44
    && options.bytes[3] === 0x46
    && options.bytes[4] === 0x2d
  ) || contentType.includes("pdf") || /\.pdf(?:$|[?#])/iu.test(resolvedUrl);
  if (isPdf) {
    return "pdf_text";
  }

  let parsed: URL | undefined;
  try {
    parsed = new URL(options.resolvedUrl);
  } catch {
    parsed = undefined;
  }
  const hostname = parsed?.hostname.toLowerCase().replace(/\.$/u, "") ?? "";
  const pathname = parsed?.pathname.toLowerCase() ?? "";
  const isArxivHost = hostname === "arxiv.org" || hostname.endsWith(".arxiv.org");
  const hasSourceEndpoint = /\/(?:e-print|src)(?:\/|$)/u.test(pathname);
  const hasGzipMagic = options.bytes.length >= 2
    && options.bytes[0] === 0x1f
    && options.bytes[1] === 0x8b;
  const hasTarMagic = options.bytes.length >= 262
    && String.fromCharCode(...options.bytes.slice(257, 262)) === "ustar";
  const hasArchiveContentType = /(?:gzip|x-gzip|x-tar|tar)/u.test(contentType);
  if (
    isArxivHost
    && (
      hasSourceEndpoint
      || hasGzipMagic
      || hasTarMagic
      || (options.sourceType === "arxiv" && hasArchiveContentType)
    )
  ) {
    return "arxiv_source_bundle";
  }
  return undefined;
}

/**
 * Resolve only the payload locator belonging to the candidate's declared
 * Data-Need kind. A malformed response must never let a scholarly full-text
 * locator override a numerical payload (or vice versa).
 */
export function resolveApiSelectedDataSourceDownloadUrl(
  source: ResearchDataAutoAcquisitionArtifact["candidateSources"][number],
): string {
  const profileUrl = source.inputKind === "literature_evidence" || source.inputKind === "theory_authority"
    ? source.scholarlyAuthorityProfile?.fullTextUrl
    : source.inputKind === "numerical_data"
      ? source.numericalDataProfile?.payloadUrl
      : undefined;
  return nonEmptyString(profileUrl) || nonEmptyString(source.url);
}

/**
 * A direct paper/identifier candidate is useful context for a numerical need,
 * but it is not itself proof that an exact numerical payload was discovered.
 * Numerical needs therefore retain direct candidates and also run the normal
 * repository/table search.
 */
export function shouldSupplementDirectDataCandidatesWithSearch(
  inputKind: ResearchDataNeedItem["inputKind"],
  directCandidateCount: number,
): boolean {
  return directCandidateCount === 0 || inputKind === "numerical_data";
}

/**
 * Returns load-bearing D-IDs that the acquisition artifact still represents
 * as unresolved. A deferred disposition cannot make a load-bearing upstream
 * acquisition obligation disappear merely by omitting it from the explicit
 * unresolvedDataNeeds array.
 */
export function collectUnresolvedLoadBearingDataNeedIds(
  artifact: ResearchDataAutoAcquisitionArtifact | undefined,
  dataNeedCheck: ResearchDataNeedCheckArtifact | undefined,
): string[] {
  if (!artifact || !dataNeedCheck) {
    return [];
  }
  const unresolved = new Set(artifact.unresolvedDataNeeds.map((entry) => nonEmptyString(entry)).filter(Boolean));
  for (const result of artifact.dataNeedResults) {
    if (["candidates_only", "unresolved", "deferred"].includes(result.disposition)) {
      unresolved.add(nonEmptyString(result.dataNeedId));
    }
  }
  return dataNeedCheck.inputs
    .filter((input) => input.role === "load_bearing" && unresolved.has(input.id))
    .map((input) => input.id);
}

export function hasDataNeedPayloadCoverage(
  dataNeedIds: string[],
  manifest: ResearchExternalDataManifest | undefined,
  uploads: Array<{
    matchedDataNeedId?: string;
    status?: string;
    filePath?: string;
  }> = [],
): boolean {
  const requiredIds = uniqueStrings(dataNeedIds.map((entry) => nonEmptyString(entry)).filter(Boolean));
  if (!requiredIds.length) {
    return false;
  }
  const coveredIds = new Set<string>();
  for (const entry of manifest?.files ?? []) {
    if (entry.status === "saved" && nonEmptyString(entry.filePath)) {
      coveredIds.add(nonEmptyString(entry.dataNeedId));
    }
  }
  for (const upload of uploads) {
    const dataNeedId = nonEmptyString(upload.matchedDataNeedId);
    if (dataNeedId && upload.status !== "unmapped" && nonEmptyString(upload.filePath)) {
      coveredIds.add(dataNeedId);
    }
  }
  return requiredIds.every((dataNeedId) => coveredIds.has(dataNeedId));
}

export interface DataIntakeAcquisitionPayloadPaths {
  rawFilePaths: string[];
  textRepresentationPaths: string[];
}

/**
 * Collects the exact saved acquisition payloads that Data Intake Validation
 * must be able to inspect. Duplicate manifest rows may bind one physical file
 * to several Data-Need IDs, so transport paths are deduplicated without
 * changing the manifest's scientific/provenance bindings.
 */
export function collectDataIntakeAcquisitionPayloadPaths(
  manifest: ResearchExternalDataManifest | undefined,
): DataIntakeAcquisitionPayloadPaths {
  const savedFiles = manifest?.files.filter((entry) => entry.status === "saved") ?? [];
  return {
    rawFilePaths: uniqueStrings(
      savedFiles
        .map((entry) => entry.filePath ?? "")
        .filter(Boolean),
    ),
    textRepresentationPaths: uniqueStrings(
      savedFiles
        .map((entry) => entry.textRepresentationPath ?? "")
        .filter(Boolean),
    ),
  };
}

const ACQUISITION_STATUSES = new Set([
  "ready_for_data_intake",
  "partial_source_only",
  "partial_public_sources_only",
  "needs_api_acquisition",
  "blocked_no_source",
  "blocked_no_public_source",
]);

const RESULT_DISPOSITIONS = new Set([
  "already_available",
  "selected_for_download",
  "candidates_only",
  "unresolved",
  "deferred",
]);

const SOURCE_STATUSES = new Set([
  "candidate",
  "selected_for_download",
  "usable_for_extraction",
  "already_available",
  "insufficient",
  "missing",
]);

const MATERIAL_TYPES = new Set([
  "source_package",
  "scholarly_full_text",
  "numeric_payload",
  "repository_record",
  "metadata_only",
  "other",
]);

const EVIDENCE_LEVELS = new Set([
  "source_exact",
  "full_text",
  "excerpt",
  "metadata_only",
  "none",
]);

const NEXT_STAGES = new Set([
  "Data Intake Validation",
  "Data Auto Acquisition",
  "Research Contract",
  "Idea Generation",
]);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function nonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readStringArray(
  record: Record<string, unknown>,
  field: string,
  issues: string[],
  label = field,
): string[] {
  if (!Array.isArray(record[field])) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeArray(label));
    return [];
  }
  const result: string[] = [];
  (record[field] as unknown[]).forEach((value, index) => {
    const normalized = nonEmptyString(value);
    if (!normalized) {
      issues.push(DATA_AUTO_ACQUISITION_MESSAGES.entryMustBeNonEmptyString(label, index));
      return;
    }
    result.push(normalized);
  });
  return result;
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = value.trim();
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

function duplicateStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      duplicates.add(value);
    }
    seen.add(value);
  }
  return [...duplicates];
}

function sameStringSet(left: string[], right: string[]): boolean {
  return left.length === right.length &&
    new Set(left).size === left.length &&
    new Set(right).size === right.length &&
    left.every((value) => right.includes(value));
}

function extractQuotedQueries(value: string): string[] {
  const queries: string[] = [];
  const patterns = [
    /'([^'\r\n]{8,320})'/g,
    /"([^"\r\n]{8,320})"/g,
    /`([^`\r\n]{8,320})`/g,
    /‘([^’\r\n]{8,320})’/g,
    /“([^”\r\n]{8,320})”/g,
  ];
  for (const pattern of patterns) {
    for (const match of value.matchAll(pattern)) {
      const query = (match[1] ?? "").replace(/\s+/g, " ").trim();
      if (query) {
        queries.push(query);
      }
    }
  }
  return uniqueStrings(queries);
}

export function buildDataAutoAcquisitionQueryPlan(
  dataNeedCheck: ResearchDataNeedCheckArtifact,
  claimEvidenceContract: ResearchClaimEvidenceContract,
): DataAutoAcquisitionQueryPlanEntry[] {
  return dataNeedCheck.inputs.map((input) => {
    const requiredEvidenceIds = new Set(input.requiredEvidenceIds);
    const matchedNoveltyObligations = claimEvidenceContract.activeNoveltyObligations
      .filter((obligation) => obligation.evidenceIds.some((evidenceId) => requiredEvidenceIds.has(evidenceId)))
      .map((obligation) => ({
        id: obligation.id,
        limitation: obligation.limitation,
        requiredAction: obligation.requiredAction,
        validationStage: obligation.validationStage,
        claimConstraint: obligation.claimConstraint,
        evidenceIds: [...obligation.evidenceIds],
      }));
    const exactQueries = matchedNoveltyObligations.flatMap((obligation) =>
      extractQuotedQueries(`${obligation.limitation}\n${obligation.requiredAction}`)
        .map((query) => ({
          query,
          origin: "contracted_novelty_obligation" as const,
          obligationIds: [obligation.id],
        })));
    const byQuery = new Map<string, DataAutoAcquisitionSearchQuery>();
    for (const entry of exactQueries) {
      const key = entry.query.toLowerCase();
      const existing = byQuery.get(key);
      if (existing) {
        existing.obligationIds = uniqueStrings([...existing.obligationIds, ...entry.obligationIds]);
      } else {
        byQuery.set(key, { ...entry, obligationIds: [...entry.obligationIds] });
      }
    }
    return {
      dataNeedId: input.id,
      label: input.label,
      role: input.role,
      inputKind: input.inputKind,
      provenanceClass: input.provenanceClass,
      upstreamStatus: input.status,
      requiredForClaimIds: [...input.requiredForClaimIds],
      requiredEvidenceIds: [...input.requiredEvidenceIds],
      exactQueries: [...byQuery.values()],
      matchedNoveltyObligations,
    };
  });
}

export function buildDataAutoAcquisitionHandoff(options: {
  dataNeedCheck: ResearchDataNeedCheckArtifact;
  claimEvidenceContract: ResearchClaimEvidenceContract;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  activeTargetTitle: string;
  activeTargetSummary: string;
  externalDataAcquisition: boolean;
}): DataAutoAcquisitionHandoff {
  const claimIds = new Set(options.dataNeedCheck.inputs.flatMap((input) => input.requiredForClaimIds));
  const evidenceIds = new Set(options.dataNeedCheck.inputs.flatMap((input) => input.requiredEvidenceIds));
  return {
    schemaVersion: "autophysicist-data-auto-acquisition-handoff-v1",
    selectedIdeaId: options.selectedIdeaId,
    selectedIdeaTitle: options.selectedIdeaTitle,
    activeTargetTitle: options.activeTargetTitle,
    activeTargetSummary: options.activeTargetSummary,
    externalDataAcquisition: options.externalDataAcquisition ? "on" : "off",
    sourceDataNeedCheckId: options.dataNeedCheck.id,
    requirementIdentity: options.dataNeedCheck.inputs.map((input) => ({
      dataNeedId: input.id,
      label: input.label,
      role: input.role,
      inputKind: input.inputKind,
      provenanceClass: input.provenanceClass,
      upstreamStatus: input.status,
      requiredForClaimIds: [...input.requiredForClaimIds],
      requiredEvidenceIds: [...input.requiredEvidenceIds],
    })),
    linkedClaims: options.claimEvidenceContract.allowedClaims
      .filter((claim) => claimIds.has(claim.id))
      .map((claim) => ({ ...claim, evidenceIds: [...claim.evidenceIds] })),
    linkedEvidenceRequirements: options.claimEvidenceContract.evidenceRequirements
      .filter((requirement) => evidenceIds.has(requirement.id))
      .map((requirement) => ({
        ...requirement,
        claimIds: [...requirement.claimIds],
      })),
    queryPlan: buildDataAutoAcquisitionQueryPlan(
      options.dataNeedCheck,
      options.claimEvidenceContract,
    ),
  };
}

// P0 refactor: every validation defect emitted by the Data Auto Acquisition
// validator below is worded here, in ONE frozen template set, so tests (and
// any operator tooling that matches on these defects) anchor on the constant
// rather than restating implementation text. Sentence shapes shared by several
// emitting sites (e.g. "<field> must be a non-empty string.") intentionally
// use a single template so the emitting layers can never drift apart.
export const DATA_AUTO_ACQUISITION_MESSAGES = Object.freeze({
  // Shapes shared across the validator (and its string-array reader).
  mustBeArray: (field: string): string => `${field} must be an array.`,
  entryMustBeObject: (field: string, index: number): string =>
    `${field}[${index}] must be an object.`,
  entryMustBeNonEmptyString: (field: string, index: number): string =>
    `${field}[${index}] must be a non-empty string.`,
  mustBeNonEmptyString: (field: string): string => `${field} must be a non-empty string.`,
  mustBeNonEmptyApiAuthoredString: (field: string): string =>
    `${field} must be a non-empty API-authored string.`,
  hasUnsupportedValue: (field: string, value: string): string =>
    `${field} has unsupported value ${value || "[empty]"}.`,
  hasUnsupportedOrEmptyValue: (field: string): string =>
    `${field} has an unsupported or empty value.`,
  referencesUnknownDataNeedCheckId: (scope: string, dataNeedId: string): string =>
    `${scope} references unknown Data-Need Check ID ${dataNeedId}.`,
  mustPreserveDataNeedCheckValue: (field: string, upstreamValue: string): string =>
    `${field} must preserve Data-Need Check value ${upstreamValue}.`,
  // Top-level identity.
  selectedIdeaIdMustEqualActiveIdea: (expectedSelectedIdeaId: string): string =>
    `selectedIdeaId must equal the active idea ID ${expectedSelectedIdeaId}.`,
  // Candidate sources.
  profileMustBeObjectWhenSupplied: (prefix: string, profileField: string): string =>
    `${prefix}.${profileField} must be an object when supplied.`,
  profileNotApplicableToInputKind: (prefix: string, profileField: string, inputKind: string): string =>
    `${prefix}.${profileField} is not applicable to inputKind ${inputKind || "[empty]"} and must be omitted.`,
  selectedNumericalSourceRequiresPayloadUrl: (prefix: string): string =>
    `${prefix}.numericalDataProfile.payloadUrl is required for a selected numerical_data source.`,
  selectedScholarlySourceRequiresFullTextUrl: (prefix: string, inputKind: string): string =>
    `${prefix}.scholarlyAuthorityProfile.fullTextUrl is required for a selected ${inputKind} source.`,
  selectedScholarlySourceRequiresScholarlyFullTextMaterial: (prefix: string, inputKind: string): string =>
    `${prefix}.materialType must be scholarly_full_text for a selected ${inputKind} source.`,
  selectedScholarlySourceRequiresDirectHttpsFullTextUrl: (prefix: string): string =>
    `${prefix}.scholarlyAuthorityProfile.fullTextUrl must be a direct HTTPS full-text payload URL, not an abstract or DOI landing page or a provider metadata/search query endpoint.`,
  selectedScholarlySourceCannotClaimUninspectedPayloadEvidence: (prefix: string, evidenceLevel: string): string =>
    `${prefix}.evidenceLevel=${evidenceLevel || "[empty]"} cannot be claimed before the selected scholarly payload is downloaded and inspected; use metadata_only or excerpt for selected_for_download.`,
  selectedSourceRequiresUrl: (prefix: string): string =>
    `${prefix}.url is required when the API selects a source for download.`,
  duplicateCandidateSourceId: (sourceId: string): string =>
    `candidateSources contains duplicate source ID ${sourceId}.`,
  candidateSourceNotReferenced: (sourceId: string): string =>
    `candidate source ${sourceId} is not referenced by any dataNeedResults entry.`,
  // Data-Need results.
  candidateSourceIdsUnknownSource: (prefix: string, sourceId: string): string =>
    `${prefix}.candidateSourceIds references unknown candidate source ${sourceId}.`,
  candidateSourceIdsWrongDataNeed: (prefix: string, sourceId: string, ownerDataNeedId: string): string =>
    `${prefix}.candidateSourceIds references ${sourceId}, which belongs to ${ownerDataNeedId}.`,
  selectedDispositionRequiresSelectedSource: (prefix: string): string =>
    `${prefix}.disposition=selected_for_download requires at least one referenced candidate source selected for download or usable for extraction.`,
  dispositionCannotReferenceSelectedSources: (prefix: string, disposition: string, selectedSourceIds: string[]): string =>
    `${prefix}.disposition=${disposition || "[empty]"} cannot reference selected download source(s) ${selectedSourceIds.join(", ")}.`,
  alreadyAvailableInconsistentWithUpstreamStatus: (prefix: string, upstreamStatus: string): string =>
    `${prefix}.disposition=already_available is inconsistent with upstreamStatus ${upstreamStatus}.`,
  availableUpstreamRequiresAlreadyAvailable: (prefix: string): string =>
    `${prefix}.upstreamStatus=available requires disposition=already_available.`,
  deferredUpstreamRequiresDeferred: (prefix: string): string =>
    `${prefix}.upstreamStatus=deferred requires disposition=deferred.`,
  validationOwnerMustBeStageName: (prefix: string): string =>
    `${prefix}.validationOwner must be a non-empty API-authored stage name.`,
  duplicateDataNeedResultId: (dataNeedId: string): string =>
    `dataNeedResults contains duplicate Data-Need Check ID ${dataNeedId}.`,
  dataNeedResultsMustCoverEveryId:
    "dataNeedResults must cover every current Data-Need Check ID exactly once without additions, omissions, renumbering, or duplicates.",
  unresolvedMustMatchResults:
    "unresolvedDataNeeds must exactly match dataNeedResults entries whose disposition is candidates_only or unresolved.",
  // Status / next-stage gates.
  readyCannotRetainUnresolvedLoadBearing: (unresolvedLoadBearingIds: string[]): string =>
    `status=ready_for_data_intake cannot retain unresolved load-bearing Data-Need IDs: ${unresolvedLoadBearingIds.join(", ")}.`,
  readyRequiresDataIntakeValidationNextStage:
    "status=ready_for_data_intake requires nextStageRecommendation=Data Intake Validation.",
  reacquisitionRequiresUnresolvedEntry:
    "nextStageRecommendation=Data Auto Acquisition requires at least one explicit unresolvedDataNeeds entry.",
});

/**
 * Checks transport identity, kind-specific locator/profile consistency, and
 * D-ID/status continuity only. It does not decide whether a source is
 * scientifically suitable, whether a payload is enough for a claim, or which
 * repair route should be chosen.
 */
export function validateDataAutoAcquisitionArtifactJson(
  artifactJson: Record<string, unknown>,
  dataNeedCheck: ResearchDataNeedCheckArtifact,
  expectedSelectedIdeaId: string,
): string[] {
  const issues: string[] = [];
  const expectedInputs = new Map(dataNeedCheck.inputs.map((input) => [input.id, input] as const));
  const expectedIds = [...expectedInputs.keys()];

  if (!nonEmptyString(artifactJson.id)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeNonEmptyString("id"));
  }
  if (nonEmptyString(artifactJson.selectedIdeaId) !== expectedSelectedIdeaId) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.selectedIdeaIdMustEqualActiveIdea(expectedSelectedIdeaId));
  }
  if (!nonEmptyString(artifactJson.selectedIdeaTitle)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeNonEmptyString("selectedIdeaTitle"));
  }
  if (!ACQUISITION_STATUSES.has(nonEmptyString(artifactJson.status))) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.hasUnsupportedValue("status", nonEmptyString(artifactJson.status)));
  }
  if (!nonEmptyString(artifactJson.summary)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeNonEmptyApiAuthoredString("summary"));
  }

  const sourceIds: string[] = [];
  const sourceById = new Map<string, { dataNeedId: string; status: string }>();
  if (!Array.isArray(artifactJson.candidateSources)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeArray("candidateSources"));
  } else {
    artifactJson.candidateSources.forEach((value, index) => {
      const source = asRecord(value);
      if (!source) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.entryMustBeObject("candidateSources", index));
        return;
      }
      const prefix = `candidateSources[${index}]`;
      const id = nonEmptyString(source.id);
      const dataNeedId = nonEmptyString(source.dataNeedId);
      const upstream = expectedInputs.get(dataNeedId);
      if (!id) issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeNonEmptyString(`${prefix}.id`));
      if (!dataNeedId) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeNonEmptyString(`${prefix}.dataNeedId`));
      } else if (!upstream) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.referencesUnknownDataNeedCheckId(`${prefix}.dataNeedId`, dataNeedId));
      }
      if (id) {
        sourceIds.push(id);
        sourceById.set(id, { dataNeedId, status: nonEmptyString(source.status) });
      }
      if (upstream && nonEmptyString(source.inputKind) !== nonEmptyString(upstream.inputKind)) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustPreserveDataNeedCheckValue(`${prefix}.inputKind`, String(upstream.inputKind ?? "[empty]")));
      }
      const sourceInputKind = nonEmptyString(source.inputKind);
      const profileRules = [
        ["sourceMaterialProfile", sourceInputKind === "source_material"],
        ["scholarlyAuthorityProfile", sourceInputKind === "literature_evidence" || sourceInputKind === "theory_authority"],
        ["numericalDataProfile", sourceInputKind === "numerical_data"],
      ] as const;
      for (const [profileField, applicable] of profileRules) {
        const profileValue = source[profileField];
        if (profileValue !== undefined && profileValue !== null && !asRecord(profileValue)) {
          issues.push(DATA_AUTO_ACQUISITION_MESSAGES.profileMustBeObjectWhenSupplied(prefix, profileField));
        }
        if (!applicable && profileValue !== undefined && profileValue !== null) {
          issues.push(DATA_AUTO_ACQUISITION_MESSAGES.profileNotApplicableToInputKind(prefix, profileField, sourceInputKind));
        }
      }
      if (!nonEmptyString(source.title)) issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeNonEmptyString(`${prefix}.title`));
      const status = nonEmptyString(source.status);
      if (!SOURCE_STATUSES.has(status)) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.hasUnsupportedValue(`${prefix}.status`, status));
      }
      if (status === "selected_for_download" || status === "usable_for_extraction") {
        if (sourceInputKind === "numerical_data") {
          const numericalProfile = asRecord(source.numericalDataProfile);
          if (!numericalProfile || !nonEmptyString(numericalProfile.payloadUrl)) {
            issues.push(DATA_AUTO_ACQUISITION_MESSAGES.selectedNumericalSourceRequiresPayloadUrl(prefix));
          }
        }
        if (sourceInputKind === "literature_evidence" || sourceInputKind === "theory_authority") {
          const scholarlyProfile = asRecord(source.scholarlyAuthorityProfile);
          if (!scholarlyProfile || !nonEmptyString(scholarlyProfile.fullTextUrl)) {
            issues.push(DATA_AUTO_ACQUISITION_MESSAGES.selectedScholarlySourceRequiresFullTextUrl(prefix, sourceInputKind));
          }
          if (status === "selected_for_download") {
            if (nonEmptyString(source.materialType) !== "scholarly_full_text") {
              issues.push(DATA_AUTO_ACQUISITION_MESSAGES.selectedScholarlySourceRequiresScholarlyFullTextMaterial(prefix, sourceInputKind));
            }
            const fullTextUrl = nonEmptyString(scholarlyProfile?.fullTextUrl);
            if (fullTextUrl && !isDirectHttpsScholarlyFullTextUrl(fullTextUrl)) {
              issues.push(DATA_AUTO_ACQUISITION_MESSAGES.selectedScholarlySourceRequiresDirectHttpsFullTextUrl(prefix));
            }
            const evidenceLevel = nonEmptyString(source.evidenceLevel);
            if (evidenceLevel === "source_exact" || evidenceLevel === "full_text") {
              issues.push(DATA_AUTO_ACQUISITION_MESSAGES.selectedScholarlySourceCannotClaimUninspectedPayloadEvidence(prefix, evidenceLevel));
            }
          }
        }
      }
      if (!MATERIAL_TYPES.has(nonEmptyString(source.materialType))) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.hasUnsupportedOrEmptyValue(`${prefix}.materialType`));
      }
      if (!EVIDENCE_LEVELS.has(nonEmptyString(source.evidenceLevel))) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.hasUnsupportedOrEmptyValue(`${prefix}.evidenceLevel`));
      }
      if (!nonEmptyString(source.notes)) issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeNonEmptyString(`${prefix}.notes`));
      if (
        (status === "selected_for_download" || status === "usable_for_extraction") &&
        !nonEmptyString(source.url)
      ) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.selectedSourceRequiresUrl(prefix));
      }
    });
  }
  for (const duplicate of duplicateStrings(sourceIds)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.duplicateCandidateSourceId(duplicate));
  }

  const resultIds: string[] = [];
  const unresolvedFromResults: string[] = [];
  const referencedSourceIds = new Set<string>();
  if (!Array.isArray(artifactJson.dataNeedResults)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeArray("dataNeedResults"));
  } else {
    artifactJson.dataNeedResults.forEach((value, index) => {
      const result = asRecord(value);
      if (!result) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.entryMustBeObject("dataNeedResults", index));
        return;
      }
      const prefix = `dataNeedResults[${index}]`;
      const dataNeedId = nonEmptyString(result.dataNeedId);
      const upstream = expectedInputs.get(dataNeedId);
      if (!dataNeedId) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeNonEmptyString(`${prefix}.dataNeedId`));
        return;
      }
      resultIds.push(dataNeedId);
      if (!upstream) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.referencesUnknownDataNeedCheckId(`${prefix}.dataNeedId`, dataNeedId));
        return;
      }
      if (nonEmptyString(result.inputKind) !== nonEmptyString(upstream.inputKind)) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustPreserveDataNeedCheckValue(`${prefix}.inputKind`, String(upstream.inputKind ?? "[empty]")));
      }
      if (nonEmptyString(result.upstreamStatus) !== upstream.status) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustPreserveDataNeedCheckValue(`${prefix}.upstreamStatus`, upstream.status));
      }
      const disposition = nonEmptyString(result.disposition);
      if (!RESULT_DISPOSITIONS.has(disposition)) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.hasUnsupportedValue(`${prefix}.disposition`, disposition));
      }
      if (disposition === "candidates_only" || disposition === "unresolved") {
        unresolvedFromResults.push(dataNeedId);
      }
      const candidateSourceIds = readStringArray(
        result,
        "candidateSourceIds",
        issues,
        `${prefix}.candidateSourceIds`,
      );
      for (const sourceId of candidateSourceIds) {
        referencedSourceIds.add(sourceId);
        const source = sourceById.get(sourceId);
        if (!source) {
          issues.push(DATA_AUTO_ACQUISITION_MESSAGES.candidateSourceIdsUnknownSource(prefix, sourceId));
        } else if (source.dataNeedId !== dataNeedId) {
          issues.push(DATA_AUTO_ACQUISITION_MESSAGES.candidateSourceIdsWrongDataNeed(prefix, sourceId, source.dataNeedId));
        }
      }
      const selectedSourceIds = candidateSourceIds.filter((sourceId) => {
        const sourceStatus = sourceById.get(sourceId)?.status;
        return sourceStatus === "selected_for_download" || sourceStatus === "usable_for_extraction";
      });
      if (disposition === "selected_for_download" && selectedSourceIds.length === 0) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.selectedDispositionRequiresSelectedSource(prefix));
      }
      if (disposition !== "selected_for_download" && selectedSourceIds.length > 0) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.dispositionCannotReferenceSelectedSources(prefix, disposition, selectedSourceIds));
      }
      if (disposition === "already_available" && upstream.status !== "available") {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.alreadyAvailableInconsistentWithUpstreamStatus(prefix, upstream.status));
      }
      if (upstream.status === "available" && disposition !== "already_available") {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.availableUpstreamRequiresAlreadyAvailable(prefix));
      }
      if (upstream.status === "deferred" && disposition !== "deferred") {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.deferredUpstreamRequiresDeferred(prefix));
      }
      if (!nonEmptyString(result.validationOwner)) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.validationOwnerMustBeStageName(prefix));
      }
      if (!nonEmptyString(result.notes)) {
        issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeNonEmptyApiAuthoredString(`${prefix}.notes`));
      }
    });
  }
  for (const duplicate of duplicateStrings(resultIds)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.duplicateDataNeedResultId(duplicate));
  }
  if (!sameStringSet(resultIds, expectedIds)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.dataNeedResultsMustCoverEveryId);
  }
  for (const sourceId of sourceIds) {
    if (!referencedSourceIds.has(sourceId)) {
      issues.push(DATA_AUTO_ACQUISITION_MESSAGES.candidateSourceNotReferenced(sourceId));
    }
  }

  const unresolvedDataNeeds = readStringArray(
    artifactJson,
    "unresolvedDataNeeds",
    issues,
  );
  if (!sameStringSet(unresolvedDataNeeds, unresolvedFromResults)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.unresolvedMustMatchResults);
  }
  for (const dataNeedId of unresolvedDataNeeds) {
    if (!expectedInputs.has(dataNeedId)) {
      issues.push(DATA_AUTO_ACQUISITION_MESSAGES.referencesUnknownDataNeedCheckId("unresolvedDataNeeds", dataNeedId));
    }
  }

  if (!Array.isArray(artifactJson.csvFiles)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.mustBeArray("csvFiles"));
  }
  readStringArray(artifactJson, "issues", issues);
  const nextStage = nonEmptyString(artifactJson.nextStageRecommendation);
  if (!NEXT_STAGES.has(nextStage)) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.hasUnsupportedValue("nextStageRecommendation", nextStage));
  }
  const artifactStatus = nonEmptyString(artifactJson.status);
  const dispositionByDataNeedId = new Map<string, string>();
  if (Array.isArray(artifactJson.dataNeedResults)) {
    for (const value of artifactJson.dataNeedResults) {
      const result = asRecord(value);
      if (result) {
        dispositionByDataNeedId.set(nonEmptyString(result.dataNeedId), nonEmptyString(result.disposition));
      }
    }
  }
  const unresolvedLoadBearingIds = dataNeedCheck.inputs
    .filter((input) =>
      input.role === "load_bearing" &&
      (
        unresolvedDataNeeds.includes(input.id) ||
        ["candidates_only", "unresolved", "deferred"].includes(
          dispositionByDataNeedId.get(input.id) ?? "",
        )
      ))
    .map((input) => input.id);
  if (artifactStatus === "ready_for_data_intake" && unresolvedLoadBearingIds.length) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.readyCannotRetainUnresolvedLoadBearing(unresolvedLoadBearingIds));
  }
  if (artifactStatus === "ready_for_data_intake" && nextStage !== "Data Intake Validation") {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.readyRequiresDataIntakeValidationNextStage);
  }
  if (nextStage === "Data Auto Acquisition" && unresolvedDataNeeds.length === 0) {
    issues.push(DATA_AUTO_ACQUISITION_MESSAGES.reacquisitionRequiresUnresolvedEntry);
  }
  return issues;
}

/**
 * The only disposition the validator accepts for an upstream status that fixes it
 * mechanically (available -> already_available, deferred -> deferred). Every other
 * upstream status leaves the disposition an API decision.
 */
function forcedDataNeedResultDisposition(
  upstreamStatus: ResearchDataNeedItem["status"],
): "already_available" | "deferred" | undefined {
  if (upstreamStatus === "available") return "already_available";
  if (upstreamStatus === "deferred") return "deferred";
  return undefined;
}

/**
 * materializeArtifactJson hook for the Data Auto Acquisition transport. It copies only
 * values the engine already holds into the fields that must echo them: for every
 * dataNeedResults entry whose dataNeedId is a current D-ID, inputKind and upstreamStatus
 * from the Data-Need Check item, and for every candidateSources entry whose dataNeedId is a
 * current D-ID, that item's inputKind. A result's disposition is preset ONLY when it is
 * missing or not one of the five accepted values, and only where the upstream status
 * fixes it (available -> already_available, deferred -> deferred); a legal but wrong
 * disposition is left for the validator to report, and candidateSourceIds,
 * unresolvedDataNeeds, status, nextStageRecommendation, an entry with an unknown
 * dataNeedId, and every other field are left exactly as authored. Never emits defects;
 * the validator still judges the accepted artifact. Applying the hook to its own output
 * changes nothing.
 */
export function materializeDataAutoAcquisitionArtifactJson(
  artifactJson: Record<string, unknown>,
  dataNeedCheck: ResearchDataNeedCheckArtifact,
): { artifactJson: Record<string, unknown>; issues: string[] } {
  const accepted = structuredClone(artifactJson);
  const upstreamById = new Map(
    (dataNeedCheck.inputs ?? []).map((input) => [nonEmptyString(input.id), input] as const),
  );
  if (Array.isArray(accepted.dataNeedResults)) {
    for (const resultValue of accepted.dataNeedResults) {
      const result = asRecord(resultValue);
      const upstream = result ? upstreamById.get(nonEmptyString(result.dataNeedId)) : undefined;
      if (!result || !upstream) {
        continue;
      }
      if (nonEmptyString(upstream.inputKind)) {
        result.inputKind = upstream.inputKind;
      }
      if (nonEmptyString(upstream.status)) {
        result.upstreamStatus = upstream.status;
      }
      if (!RESULT_DISPOSITIONS.has(nonEmptyString(result.disposition))) {
        const forced = forcedDataNeedResultDisposition(upstream.status);
        if (forced) {
          result.disposition = forced;
        }
      }
    }
  }
  if (Array.isArray(accepted.candidateSources)) {
    for (const sourceValue of accepted.candidateSources) {
      const source = asRecord(sourceValue);
      const upstream = source ? upstreamById.get(nonEmptyString(source.dataNeedId)) : undefined;
      if (!source || !upstream || !nonEmptyString(upstream.inputKind)) {
        continue;
      }
      source.inputKind = upstream.inputKind;
    }
  }
  return { artifactJson: accepted, issues: [] };
}
