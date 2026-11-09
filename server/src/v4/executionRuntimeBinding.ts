import { isDeepStrictEqual } from "node:util";
import { executionCanonical, executionHash, executionRelativePath } from "./programPackage.js";
import type { V4Artifact } from "./types.js";
import { PROGRAM_AMENDMENT_CANDIDATE_KIND, validateProgramAmendmentCandidate } from "./programAmendmentBindings.js";

const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const artifactCanonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(artifactCanonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${artifactCanonical(child)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";

/** Pure byte/identity verification; does not execute code or infer scientific equivalence of an operational amendment. */
export function executionRuntimeBindingIssues(artifacts: readonly V4Artifact[], receipt: Record<string, unknown>, readArtifactIds?: readonly string[]): string[] {
  try {
    const packages = artifacts.filter(artifact => artifact.kind === "program_data_preparation");
    if (packages.length !== 1) throw new Error("Execution requires one exact accepted program package.");
    const original = packages[0];
    const candidates = artifacts.filter(artifact => artifact.kind === PROGRAM_AMENDMENT_CANDIDATE_KIND && artifact.id === receipt.packageArtifactId);
    if (candidates.length > 1) throw new Error("Execution amendment candidate identity is ambiguous.");
    const candidate = candidates[0];
    if (candidate) {
      validateProgramAmendmentCandidate(artifacts, candidate);
      if (receipt.stageId !== candidate.stageId || receipt.runtimeAmendment !== undefined
        || !isDeepStrictEqual(receipt.programAmendment, { basePackageArtifactId: original.id, basePackageArtifactSha256: original.sha256 }))
        throw new Error("Execution amendment receipt requires the actual current stage and exact immutable original package binding.");
      if (readArtifactIds && [original.id, candidate.id, String(candidate.content.assessmentArtifactId)].some(id => !readArtifactIds.includes(id)))
        throw new Error("Execution amendment assessment must read the complete original package, initial assessment and candidate.");
    } else if (receipt.programAmendment !== undefined) throw new Error("Execution receipt cites an absent scientific amendment candidate.");
    const base = candidate ?? original;
    if (base.sha256 !== executionHash(artifactCanonical(base.content)) || receipt.packageArtifactId !== base.id || receipt.packageArtifactSha256 !== base.sha256)
      throw new Error("Execution receipt does not bind the exact immutable original package content/hash.");
    const effective = structuredClone(rec(candidate ? rec(candidate.content.content).programPackage : base.content.programPackage)), files = effective.files;
    if (!Array.isArray(files) || !files.length) throw new Error("Execution package has no complete source files.");
    const paths = new Set<string>();
    for (const value of files) {
      const file = rec(value), path = executionRelativePath(file.path);
      if (typeof file.content !== "string" || paths.has(path.toLowerCase())) throw new Error("Execution source files must have complete text and unique safe paths.");
      paths.add(path.toLowerCase());
    }
    const amendments = candidate ? [] : artifacts.filter(artifact => artifact.kind === "external_evidence" && rec(artifact.content.record).schemaVersion === "v4-execution-runtime-amendment-v1");
    if (amendments.length > 1) throw new Error("Multiple runtime amendments are ambiguous; no effective code was selected.");
    if (!amendments.length) {
      if (receipt.runtimeAmendment !== undefined) throw new Error("Execution receipt cites an absent runtime amendment.");
    } else {
      const amendment = amendments[0], record = rec(amendment.content.record);
      if (amendment.sha256 !== executionHash(artifactCanonical(amendment.content)) || amendment.author !== "local_mechanical"
        || amendment.stageId !== "program_execution" || amendment.content.admission !== "engine_observed"
        || record.provenance !== "explicit_user_runtime_budget_change" || record.policy !== "v4-single-operation-30m-v1"
        || record.basePackageArtifactId !== base.id || record.basePackageArtifactSha256 !== base.sha256
        || record.scientificChangeAuthorized !== false || record.semanticEquivalence !== "operator_reviewed_not_machine_proven"
        || !Array.isArray(record.files) || !record.files.length)
        throw new Error("Runtime amendment is not an exact trusted operational-only record for the immutable original package.");
      if (!isDeepStrictEqual(receipt.runtimeAmendment, { artifactId: amendment.id, artifactSha256: amendment.sha256 }))
        throw new Error("Execution receipt must cite the exact applicable runtime amendment identity/hash.");
      if (readArtifactIds && (!readArtifactIds.includes(base.id) || !readArtifactIds.includes(amendment.id)))
        throw new Error("Execution assessment must read the complete original package and complete runtime amendment.");
      const replaced = new Set<string>();
      for (const value of record.files) {
        const file = rec(value), path = executionRelativePath(file.path);
        if (Object.keys(file).sort().join() !== "beforeSha256,content,path,sha256" || replaced.has(path.toLowerCase()) || typeof file.content !== "string"
          || executionHash(file.content) !== file.sha256) throw new Error("Runtime amendment replacement files are incomplete, duplicated or hash-inconsistent.");
        const original = files.map(rec).find(item => item.path === path);
        if (!original || executionHash(String(original.content)) !== file.beforeSha256) throw new Error("Runtime amendment does not bind exact original file bytes.");
        replaced.add(path.toLowerCase()); original.content = file.content;
      }
    }
    if (receipt.packageSha256 !== executionHash(executionCanonical(effective))) throw new Error("Execution receipt effective package hash differs from the complete applicable code and inputs.");
    const expectedFiles = files.map(rec).map(file => ({ relativePath: file.path, bytes: Buffer.byteLength(String(file.content), "utf8"), sha256: executionHash(String(file.content)) }));
    if (!isDeepStrictEqual(receipt.codeFiles, expectedFiles)) throw new Error("Execution receipt code-file hashes/lengths/paths do not match every effective source file.");
    return [];
  } catch (error) { return [error instanceof Error ? error.message : "Invalid execution runtime binding."]; }
}
