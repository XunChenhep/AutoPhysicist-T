import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { V4Artifact, V4DataSourceDiscoveryBinding, V4ProviderRequest } from "./types.js";
import { DATA_SOURCE_DISCOVERY_BINDING, hasDataSourceDiscoveryPolicy, workspaceDataDiscoveryPolicyRecord } from "./dataSourceDiscoveryPolicy.js";
import { parseAcquisitionArxivId } from "./acquisitionMetadata.js";
import { parseAcquisitionDoi } from "./doiSourceIdentity.js";
import { prepareExternalEvidence } from "./externalEvidence.js";
import { admittedLiveLiteratureReceipts } from "./liveLiteratureEvidence.js";
import { matchesVerifiedFullTextSourceIdentity } from "./liveFullTextEvidence.js";
import { validatedFullTextResources } from "./fullTextResources.js";
import { readSourcePackageSeed } from "./sourcePackage.js";

const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const rows = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(rec) : [];
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const text = (value: unknown): value is string => typeof value === "string" && !!value.trim() && value.length <= 4096
  && ![...value].some(c => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)));
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
const hash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
const intact = (artifact: V4Artifact, artifacts: readonly V4Artifact[]) => artifacts.filter(a => a.id === artifact.id).length === 1
  && sha(artifact.sha256) && hash(artifact.content) === artifact.sha256;

/** Storage validates structure; the request parser additionally checks the frozen authorities. */
export function validDataSourceDiscoveryBinding(value: unknown): value is V4DataSourceDiscoveryBinding {
  const v = rec(value);
  return Object.keys(v).sort().join() === "dataNeedArtifactId,dataNeedArtifactSha256,dataNeedId,researchContractArtifactId,researchContractArtifactSha256,schemaVersion,scientificObject,sourceRequirements"
    && v.schemaVersion === "v4-data-source-discovery-v1" && sha(v.dataNeedArtifactSha256) && sha(v.researchContractArtifactSha256)
    && [v.dataNeedArtifactId, v.researchContractArtifactId, v.dataNeedId, v.scientificObject, v.sourceRequirements].every(text);
}

export function validDataSourceDiscoveryAuthorities(value: unknown, artifacts: readonly V4Artifact[]): boolean {
  if (!validDataSourceDiscoveryBinding(value)) return false;
  const authority = (id: string, kind: string, sha256: string) => artifacts.filter(a => a.id === id && a.kind === kind && a.sha256 === sha256
    && ["externally_supplied", "simulated_api"].includes(a.author) && intact(a, artifacts));
  const need = authority(value.dataNeedArtifactId, "data_need_check", value.dataNeedArtifactSha256);
  return need.length === 1 && rows(need[0].content.inputs).filter(row => row.id === value.dataNeedId).length === 1
    && authority(value.researchContractArtifactId, "research_contract_bundle", value.researchContractArtifactSha256).length === 1;
}

export function dataSourceDiscoveryCapability(request: V4ProviderRequest, reads: readonly string[]) {
  if (request.stageId !== "data_contract" || !hasDataSourceDiscoveryPolicy(request)) return null;
  const policy = request.artifacts.filter(a => reads.includes(a.id) && a.kind === "external_evidence" && a.author === "local_mechanical"
    && a.content.admission === "engine_observed" && String(rec(a.content.record).schemaVersion).startsWith("v4-workspace-data-discovery-policy-")).at(-1);
  if (!policy || !intact(policy, request.artifacts) || !isDeepStrictEqual(policy.content.record, workspaceDataDiscoveryPolicyRecord(true))) return null;
  return { schemaVersion: "v4-workspace-tool-capability-v1", policyArtifactId: policy.id, policySha256: policy.sha256,
    tool: "literature_search", allowedStages: ["data_contract"], maxQueries: 2, maxResults: 10, maxQueryChars: 4096,
    dataSourceDiscoveryPolicy: { ...DATA_SOURCE_DISCOVERY_BINDING } };
}

/** No accepted Data Need or Contract is changed; the author selects an existing input and writes the query purpose. */
export function bindDataSourceDiscovery(value: unknown, request: V4ProviderRequest): V4DataSourceDiscoveryBinding {
  const v = rec(value), reads = request.preparedInput?.readArtifactIds ?? [];
  if (request.stageId !== "data_contract" || !hasDataSourceDiscoveryPolicy(request)
    || Object.keys(v).sort().join() !== "dataNeedId,queries,scientificObject,sourceRequirements"
    || ![v.dataNeedId, v.scientificObject, v.sourceRequirements].every(text))
    throw new Error("Discovery requires one existing Data Need ID, an explicit scientific object, source requirements and exact queries; never a downloadable sourceIdentity.");
  const authority = (kind: string) => {
    const matches = request.artifacts.filter(a => a.kind === kind && reads.includes(a.id)
      && ["externally_supplied", "simulated_api"].includes(a.author));
    if (matches.length !== 1 || !intact(matches[0], request.artifacts)) throw new Error(`Discovery requires one complete unchanged accepted ${kind} authority.`);
    return matches[0];
  };
  const need = authority("data_need_check"), contract = authority("research_contract_bundle");
  if (rows(need.content.inputs).filter(row => row.id === v.dataNeedId).length !== 1)
    throw new Error("Discovery must select one exact input in the frozen Data Need inventory; it cannot add, rename or reclassify an input.");
  if (request.artifacts.some(a => a.kind === "data_contract" && a.stageId === "data_contract" && ["externally_supplied", "simulated_api"].includes(a.author)))
    throw new Error("An accepted Data Contract cannot be rewritten by source discovery.");
  return { schemaVersion: "v4-data-source-discovery-v1", dataNeedArtifactId: need.id, dataNeedArtifactSha256: need.sha256,
    dataNeedId: v.dataNeedId as string, researchContractArtifactId: contract.id, researchContractArtifactSha256: contract.sha256,
    scientificObject: v.scientificObject as string, sourceRequirements: v.sourceRequirements as string };
}

function sameIdentity(identity: string, known: unknown): boolean {
  if (!text(known)) return false;
  if (identity === known) return true;
  try {
    const wanted = parseAcquisitionArxivId(identity), source = parseAcquisitionArxivId(known);
    return wanted.baseId.toLowerCase() === source.baseId.toLowerCase() && (!wanted.version || wanted.version === source.version);
  } catch { /* An unrelated spelling cannot create an identity. */ }
  try {
    const url = known.startsWith("https://doi.org/") ? new URL(known) : null;
    const doi = url && !url.search && !url.hash ? url.pathname.slice(1) : known;
    return parseAcquisitionDoi(identity) === identity && parseAcquisitionDoi(doi) === identity;
  } catch { return false; }
}

function searchEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return ["arxiv.org", "export.arxiv.org"].includes(url.hostname) && url.pathname === "/api/query"
      || url.hostname === "inspirehep.net" && url.pathname.replace(/\/$/, "") === "/api/literature";
  } catch { return false; }
}

/** Build once for an entire validation/directory; receipt/resource reconstruction is never repeated per source row.
 * Only availability/identity proof. Passing the inventory to verifiers does not declare scientific reading. */
export function availableDataSourceIdentityInventory(artifacts: readonly V4Artifact[]) {
  const known: string[] = [];
  const artifactIds = new Set<string>();
  const add = (...values: unknown[]) => values.forEach(value => { if (text(value) && !searchEndpoint(value)) known.push(value); });
  const allIds = artifacts.map(a => a.id);
  const liveRoots = admittedLiveLiteratureReceipts(artifacts).filter(a => intact(a, artifacts));
  for (const root of liveRoots) {
    const record = rec(root.content.record), receipt = rec(record.receipt ?? rec(record.retrievalResult).receipt);
    for (const observation of rows(receipt.observations)) for (const hit of rows(observation.hits)) add(hit.url, hit.arxivId, hit.doi);
  }
  const resourceIds = new Set<string>();
  try { validatedFullTextResources(artifacts).forEach(item => resourceIds.add(item.artifact.id)); } catch { /* Invalid resource inventories grant no identity. */ }
  for (const artifact of artifacts) {
    if (!intact(artifact, artifacts)) continue;
    if (artifact.kind === "source_seed" && artifact.author === "user_seed") {
      try {
        const seed = readSourcePackageSeed(artifact.content);
        artifactIds.add(artifact.id);
        add(artifact.id);
        const identities = [seed.claimedIdentity];
        for (const file of seed.files.filter(file => ["source", "literature", "data"].includes(file.role))) {
          add(file.rawSha256, file.provenance.sourceUrl); identities.push(file.claimedIdentity);
        }
        for (const identity of identities) {
          try {
            const source = parseAcquisitionArxivId(String(identity.arxivId));
            add(source.id);
            if (!source.version && /^v[1-9][0-9]*$/.test(identity.version ?? "")) add(`${source.baseId}${identity.version}`);
          } catch { /* Plain upload labels are not canonical paper identities. */ }
          try { add(parseAcquisitionDoi(String(identity.doi))); } catch { /* No DOI is guessed from text. */ }
        }
      } catch { /* Malformed packages cannot lend a source identity. */ }
      continue;
    }
    if (artifact.kind === "source_formula_ledger" && ["externally_supplied", "simulated_api"].includes(artifact.author)) { add(artifact.id); artifactIds.add(artifact.id); continue; }
    if (artifact.kind !== "external_evidence" || artifact.author !== "local_mechanical") continue;
    const record = rec(artifact.content.record);
    if (!["literature_document", "dataset"].includes(String(record.category))) continue;
    let verified = resourceIds.has(artifact.id);
    if (artifact.content.admission === "operator_supplied") {
      try {
        const input = Object.fromEntries(["category", "title", "sourceUrl", "observedAt", "accessLevel", "query", "provider", "fileName", "mediaType", "contentBase64"]
          .filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]]));
        verified = isDeepStrictEqual(prepareExternalEvidence(input), record);
      } catch { verified = false; }
    } else if (artifact.content.admission === "engine_observed") {
      if (record.accessLevel === "full_text" && !verified) verified = [record.sourceUrl, record.sourceIdentity].some(identity =>
        matchesVerifiedFullTextSourceIdentity(identity, artifact, { artifacts, readArtifactIds: allIds }));
      if (["metadata", "abstract"].includes(String(record.accessLevel))) {
        const binding = rec(record.receiptBinding);
        verified = liveRoots.some(root => {
          const r = rec(root.content.record), receipt = rec(r.receipt ?? rec(r.retrievalResult).receipt);
          return receipt.planSha256 === binding.planSha256 && receipt.sourceScopeSha256 === binding.sourceScopeSha256
            && rows(receipt.observations).some(observation => observation.responseSha256 === binding.responseSha256
              && rows(observation.hits).some(hit => hit.url === record.sourceUrl && hit.rawRecordLocator === binding.sourceResponseLocator
                && hit.abstract === record.text && hit.title === record.title));
        });
      }
    }
    if (verified) { add(artifact.id, record.rawSha256, record.sourceIdentity, record.sourceUrl); artifactIds.add(artifact.id); }
  }
  return { artifactIds, matches: (identity: unknown) => typeof identity === "string" && known.some(value => sameIdentity(identity, value)) };
}

export function dataContractSourceIdentityIssues(requirements: unknown, artifacts: readonly V4Artifact[]): string[] {
  const inventory = availableDataSourceIdentityInventory(artifacts);
  return rows(requirements).flatMap(row => inventory.matches(row.sourceIdentity) ? []
    : [`Data Contract input ${String(row.dataNeedId)} has no exact available admitted source identity. Keep its source unresolved and use the explicit discovery action; scientific prose, search-result URLs and invented versions are not downloadable sources.`]);
}
