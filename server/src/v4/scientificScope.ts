import type { V4Artifact } from "./types.js";
import { isDeepStrictEqual } from "node:util";
import { acceptedProgramAmendmentArtifact } from "./programAmendmentBindings.js";

export interface ResearchClaim { id: string; role: "central" | "optional"; statement: string; dependencyIds: string[]; successCriterion: string; evidenceRequirementIds: string[] }
export interface ResearchDependency { id: string; kind: string; description: string; dependsOn: string[]; status: "supported" | "unresolved" | "invalid"; evidenceIds: string[] }
export interface ResearchScopeChange { kind: "claim" | "dependency"; id: string; status: "withdrawn" | "blocked" | "invalid" | "unresolved" | "supported"; reason: string; evidenceIds: string[] }
export interface ResearchScopeProjection {
  contractArtifactId: string | null;
  claims: ResearchClaim[];
  dependencies: ResearchDependency[];
  claimStatuses: Record<string, "active" | "blocked" | "withdrawn">;
  dependencyStatuses: Record<string, "supported" | "unresolved" | "invalid">;
  retainedClaimIds: string[];
  blockedClaimIds: string[];
  withdrawnClaimIds: string[];
  minimumContributionClaimIds: string[];
  minimumContributionDependencyIds: string[];
  minimumContributionViable: boolean;
  centralTargetViable: boolean;
  /** Viable is not supported: initial future work may remain unresolved. */
  retainedDependenciesSupported: boolean;
  unresolvedRetainedDependencyIds: string[];
  issues: string[];
}
export function researchRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export function researchRows(value: unknown): Record<string, unknown>[] { return Array.isArray(value) ? value.map(researchRecord) : []; }
export function researchStrings(value: unknown): string[] { return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : []; }
export function researchArtifact(artifacts: readonly V4Artifact[], kind: string): V4Artifact | undefined {
  const amended = acceptedProgramAmendmentArtifact(artifacts, kind);
  if (amended) return amended;
  if (kind === "derivation_execution") {
    const bindings = artifacts.filter(a => a.kind === "derivation_accepted_version");
    if (bindings.length > 1) throw new Error("Ambiguous final derivation version.");
    if (bindings.length) {
      const binding = bindings[0], b = binding.content;
      const proof = artifacts.find(a => a.id === b.proofId), candidate = artifacts.find(a => a.id === b.candidateId);
      const review = artifacts.find(a => a.id === b.reviewId), original = artifacts.find(a => a.id === b.originalArtifactId);
      if (binding.author !== "local_mechanical" || binding.id !== "derivation_review:accepted_version"
        || b.schemaVersion !== "v4-derivation-accepted-version-v1" || proof?.kind !== "reviewed_derivation" || proof.sha256 !== b.proofSha256
        || candidate?.kind !== "derivation_revision_candidate" || candidate.sha256 !== b.candidateSha256
        || original?.kind !== "derivation_execution" || original.sha256 !== b.originalSha256
        || review?.id !== "derivation_review:derivation_review" || review.sha256 !== b.reviewSha256 || review.content.status !== "passed"
        || !researchStrings(review.content.reviewedArtifactIds).includes(candidate.id)
        || !isDeepStrictEqual(proof.content, candidate.content.content)) throw new Error("Invalid final reviewed derivation binding.");
      return proof;
    }
  }
  const found = artifacts.filter(item => item.kind === kind);
  if (found.length > 1) throw new Error(`Ambiguous accepted scientific authority ${kind}.`);
  return found[0];
}

/** Exact frozen prerequisites. Traversal terminates on cycles; projection separately rejects them. */
export function researchDependencyAncestors(dependencies: readonly ResearchDependency[], id: string): string[] {
  const byId = new Map(dependencies.map(item => [item.id, item]));
  const seen = new Set([id]); const ancestors: string[] = [];
  const visit = (current: string): void => {
    for (const parent of byId.get(current)?.dependsOn ?? []) {
      if (seen.has(parent)) continue;
      seen.add(parent); ancestors.push(parent); visit(parent);
    }
  };
  visit(id);
  return ancestors;
}

/** Frozen RC plus append-only downstream events, never a rewritten scientific target. */
export function projectResearchScope(artifacts: readonly V4Artifact[]): ResearchScopeProjection {
  const bundle = researchArtifact(artifacts, "research_contract_bundle");
  const cec = researchRecord(bundle?.content.claimEvidenceContract);
  const claims = researchRows(cec.claims).map(x => ({ id: String(x.id), role: x.role, statement: String(x.statement), dependencyIds: researchStrings(x.dependencyIds), successCriterion: String(x.successCriterion), evidenceRequirementIds: researchStrings(x.evidenceRequirementIds) })) as ResearchClaim[];
  const dependencies = researchRows(cec.dependencies).map(x => ({ id: String(x.id), kind: String(x.kind), description: String(x.description), dependsOn: researchStrings(x.dependsOn), status: x.status, evidenceIds: researchStrings(x.evidenceIds) })) as ResearchDependency[];
  const claimStatuses: ResearchScopeProjection["claimStatuses"] = Object.fromEntries(claims.map(c => [c.id, "active"]));
  const dependencyStatuses: ResearchScopeProjection["dependencyStatuses"] = Object.fromEntries(dependencies.map(d => [d.id, d.status]));
  const issues: string[] = [];
  const claimIds = new Set(claims.map(c => c.id));
  const dependencyIds = new Set(dependencies.map(d => d.id));
  if (claims.length !== claimIds.size || dependencies.length !== dependencyIds.size) issues.push("RC claim/dependency IDs must be unique.");
  const visiting = new Set<string>(); const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) { issues.push(`RC dependency cycle at ${id}.`); return; }
    if (visited.has(id)) return;
    visiting.add(id);
    for (const parent of dependencies.find(d => d.id === id)?.dependsOn ?? []) {
      if (!dependencyIds.has(parent)) issues.push(`Dependency ${id} references unknown dependency ${parent}.`);
      else visit(parent);
    }
    visiting.delete(id); visited.add(id);
  };
  dependencies.forEach(d => visit(d.id));
  for (const claim of claims) for (const id of claim.dependencyIds)
    if (!dependencyIds.has(id)) issues.push(`Claim ${claim.id} references unknown dependency ${id}.`);
  const minimum = researchRecord(cec.minimumContribution);
  const minimumContributionClaimIds = researchStrings(minimum.claimIds);
  const minimumContributionDependencyIds = researchStrings(minimum.dependencyIds);
  for (const id of minimumContributionClaimIds) if (!claimIds.has(id)) issues.push(`Minimum contribution references unknown claim ${id}.`);
  for (const id of minimumContributionDependencyIds) if (!dependencyIds.has(id)) issues.push(`Minimum contribution references unknown dependency ${id}.`);
  const afterContract = bundle ? artifacts.slice(artifacts.indexOf(bundle) + 1) : [];
  const supportRevoked = new Set<string>();
  for (const artifact of afterContract) for (const change of researchRows(artifact.content.scopeChanges)) {
    const id = String(change.id);
    if (change.kind === "claim") {
      if (!claimIds.has(id)) issues.push(`Scope change references unknown frozen claim ${id}.`);
      else if (change.status !== "withdrawn" && change.status !== "blocked") issues.push(`Claim ${id} may only be blocked or withdrawn.`);
      else if (claimStatuses[id] === "withdrawn" && change.status !== "withdrawn") issues.push(`Withdrawn claim ${id} cannot be restored or relabeled.`);
      else claimStatuses[id] = change.status;
    } else if (change.kind === "dependency") {
      if (!dependencyIds.has(id)) issues.push(`Scope change references unknown frozen dependency ${id}.`);
      else if (!["invalid", "unresolved", "supported"].includes(String(change.status))) issues.push(`Dependency ${id} has an invalid support event.`);
      else if (dependencyStatuses[id] === "invalid" && change.status !== "invalid") issues.push(`Invalid dependency ${id} cannot be restored or softened.`);
      else if (change.status === "supported" && (dependencyStatuses[id] !== "unresolved" || supportRevoked.has(id) || !researchStrings(change.evidenceIds).length)) issues.push(`Dependency ${id} support may only discharge initial unresolved work once with explicit new evidence; revoked support cannot revive.`);
      else {
        if (dependencyStatuses[id] === "supported" && change.status !== "supported") supportRevoked.add(id);
        dependencyStatuses[id] = change.status as ResearchDependency["status"];
      }
    } else issues.push("Scope changes require an explicit claim or dependency kind.");
  }
  const isInvalid = (id: string, seen = new Set<string>()): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    return dependencyStatuses[id] === "invalid" || (dependencies.find(d => d.id === id)?.dependsOn ?? []).some(parent => isInvalid(parent, seen));
  };
  for (const claim of claims) if (claim.dependencyIds.some(id => isInvalid(id)) && claimStatuses[claim.id] === "active") {
    // Fail closed instead of silently deleting the author's retained claim.
    issues.push(`Invalid dependency reaches retained claim ${claim.id}; explicitly block or withdraw that claim in the same accepted event.`);
    claimStatuses[claim.id] = "blocked";
  }
  const retainedClaimIds = claims.filter(c => claimStatuses[c.id] === "active").map(c => c.id);
  const blockedClaimIds = claims.filter(c => claimStatuses[c.id] === "blocked").map(c => c.id);
  const withdrawnClaimIds = claims.filter(c => claimStatuses[c.id] === "withdrawn").map(c => c.id);
  const central = claims.filter(c => c.role === "central");
  const requiredDeps = new Set<string>();
  const requireDependency = (id: string): void => {
    if (requiredDeps.has(id)) return;
    requiredDeps.add(id); (dependencies.find(d => d.id === id)?.dependsOn ?? []).forEach(requireDependency);
  };
  claims.filter(c => claimStatuses[c.id] === "active").forEach(c => c.dependencyIds.forEach(requireDependency));
  minimumContributionDependencyIds.forEach(requireDependency);
  const unresolvedRetainedDependencyIds = [...requiredDeps].filter(id => dependencyStatuses[id] !== "supported");
  return {
    contractArtifactId: bundle?.id ?? null, claims, dependencies, claimStatuses, dependencyStatuses,
    retainedClaimIds, blockedClaimIds, withdrawnClaimIds, minimumContributionClaimIds, minimumContributionDependencyIds,
    minimumContributionViable: Boolean(bundle) && minimumContributionClaimIds.length > 0 && minimumContributionDependencyIds.length > 0
      && minimumContributionClaimIds.every(id => claimStatuses[id] === "active") && !minimumContributionDependencyIds.some(id => isInvalid(id)),
    centralTargetViable: central.length > 0 && central.every(c => claimStatuses[c.id] === "active"),
    retainedDependenciesSupported: Boolean(bundle) && requiredDeps.size > 0 && !unresolvedRetainedDependencyIds.length,
    unresolvedRetainedDependencyIds, issues,
  };
}

/** Prompt-only view: name each dependency field for the vintage it actually carries. projectResearchScope copies
 * the frozen contract's dependency rows through unchanged (scientificScope.ts:72 `status: x.status, evidenceIds:
 * researchStrings(x.evidenceIds)`) while an accepted scope event rewrites only `dependencyStatuses[id]`
 * (scientificScope.ts:114 - the single status write in this file, and no line ever writes a row), so after the
 * first discharge a row's status is the contract's original declaration and disagrees with the current value.
 * Renaming BOTH keys states both vintages wherever the section is emitted, including the eight stages the
 * evidence_synthesis-only legend at manualResearchProtocol.ts:486 never reaches; derivationAssessmentBindings.ts:64
 * already draws the same frozenDeclaredStatus-versus-current distinction for the native stages. Row VALUES are
 * untouched, so whatever sharing the encoder chose for that array is unchanged, and an object KEY is never
 * table-shared (losslessContextEncoding.ts:14 "Expand EVERY string VALUE (also metadata/columns), never object
 * KEYS"). Safe at the prompt boundary alone: no caller of projectResearchScope reads a row's status or evidenceIds -
 * controller.ts:1012, dataDependencyResponsibilities.ts:11-20, derivationAssessmentBindings.ts:40-65,
 * scientificEvidenceIntegrity.ts:359-433 and scientificValidation.ts:336/354-356/628/779-796/891-938 read
 * id/kind/dependsOn and take status from dependencyStatuses. The frozen rows stay in the section because
 * scientificScope.ts:111 (`change.status === "supported" && (dependencyStatuses[id] !== "unresolved" || ...)`) lets
 * support discharge only an INITIALLY unresolved dependency, so a downstream author needs that declaration.
 * Residual, NOT fixed here: the evidence that discharged a dependency is still absent from the projection - it
 * lives on downstream scopeChanges events, which :111 tests for non-emptiness and never merges into a row. */
export function frozenScopeProjectionSection(scope: ResearchScopeProjection): Record<string, unknown> {
  const { contractArtifactId, claims, dependencies, claimStatuses, dependencyStatuses, ...rest } = scope;
  return { contractArtifactId, claims, frozenContractDependencies: dependencies, claimStatuses,
    currentDependencyStatuses: dependencyStatuses, ...rest };
}

export function validateResearchScopeChanges(artifacts: readonly V4Artifact[], changes: unknown): string[] {
  if (!Array.isArray(changes)) return ["scopeChanges must be an explicit array, including when no scope changed."];
  const keys = new Set<string>(); const issues: string[] = [];
  for (const change of researchRows(changes)) {
    const key = `${change.kind}:${change.id}`;
    if (keys.has(key)) issues.push(`Duplicate scope event ${key}.`);
    keys.add(key);
  }
  const projected = projectResearchScope([...artifacts, { id: "pending:scope", stageId: "pending", kind: "pending", content: { scopeChanges: changes }, sha256: "pending", author: "externally_supplied" }]);
  // Check new support only, without rewriting or retroactively invalidating accepted history.
  // Atomic events may discharge parent and child in either order; each still needs its own
  // stage/evidence validation, and the frozen graph's cycle checks remain authoritative.
  for (const change of researchRows(changes)) if (change.kind === "dependency" && change.status === "supported") {
    const unready = researchDependencyAncestors(projected.dependencies, String(change.id))
      .filter(id => projected.dependencyStatuses[id] !== "supported");
    if (unready.length) issues.push(`Dependency ${change.id} cannot become supported before its complete parent dependencies are supported: ${unready.join(", ")}.`);
  }
  return [...issues, ...projected.issues];
}
