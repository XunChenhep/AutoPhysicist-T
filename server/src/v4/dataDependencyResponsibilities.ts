import { projectResearchScope, researchDependencyAncestors, researchRows } from "./scientificScope.js";
import type { V4Artifact } from "./types.js";

/** Prepared engine instruction identity, never an authored scientific field. */
export const DATA_DEPENDENCY_RESPONSIBILITY_VERSION = "v4-data-intake-responsibilities-v1";

/** Exact pending frozen work only. This projection does not decide whether data support it. */
export function dataDependencyResponsibilities(artifacts: readonly V4Artifact[]) {
  const scope = projectResearchScope(artifacts);
  const pending = new Set(scope.unresolvedRetainedDependencyIds);
  const dependencies = scope.dependencies.filter(dependency => dependency.kind === "data"
    && scope.dependencyStatuses[dependency.id] === "unresolved" && pending.has(dependency.id)).map(dependency => ({
    dependencyId: dependency.id,
    description: dependency.description,
    parentDependencyIds: dependency.dependsOn,
    affectedRetainedClaimIds: scope.claims.filter(claim => scope.retainedClaimIds.includes(claim.id)
      && claim.dependencyIds.some(id => id === dependency.id
        || researchDependencyAncestors(scope.dependencies, id).includes(dependency.id))).map(claim => claim.id),
    requiredByMinimumContribution: scope.minimumContributionDependencyIds.some(id => id === dependency.id
      || researchDependencyAncestors(scope.dependencies, id).includes(dependency.id)),
  }));
  if (!scope.contractArtifactId || !dependencies.length) return null;
  return {
    version: DATA_DEPENDENCY_RESPONSIBILITY_VERSION,
    responsibleStage: "data_intake_validation",
    contractArtifactId: scope.contractArtifactId,
    dependencies,
    placement: "Before submitting the normal scientific Intake artifact, author exactly one dependency scopeChanges event for EACH listed dependencyId, using supported, unresolved or invalid, with your actual nonempty reason and the supplied evidence IDs that justify it. This is the final existing stage that may support a data-kind dependency. Acquisition or content.status=usable does not automatically support it. Choose unresolved when the contracted scientific requirement is not established; an explicit unresolved assessment is valid and creates no technical failure. Missing evidence may use evidenceIds:[] with the actual absence explained, never invented support. Invalid requires genuine invalidity, not mere absence, and explicit blocking/withdrawal of affected retained claims under the existing scope rules. All complete-parent and evidence rules remain in force. Do not repeat already accepted support or change the frozen contract. This checklist is instruction metadata, not response content or prefilled science; use the existing scopeChanges field, not a new field, stage or call. Tool requests and reading notes are not the final Intake assessment; artifacts:[] remains available for a truthful adverse diagnostic when no valid scientific artifact can be authored.",
  };
}

/** New-policy completeness check; ordinary schema/scope/evidence validation remains authoritative. */
export function validateDataDependencyResponsibilities(artifacts: readonly V4Artifact[], changes: unknown): string[] {
  const due = dataDependencyResponsibilities(artifacts)?.dependencies ?? [];
  const events = researchRows(changes);
  return due.flatMap(dependency => {
    const matches = events.filter(event => event.kind === "dependency" && event.id === dependency.dependencyId
      && ["supported", "unresolved", "invalid"].includes(String(event.status)));
    return matches.length === 1 ? [] : [
      `Data Intake dependency ${dependency.dependencyId} needs exactly one explicit supported/unresolved/invalid scopeChanges assessment with its actual reason and evidence before acceptance. This is the final existing data-support stage; usable inputs do not automatically discharge it. An honest unresolved assessment is permitted.`,
    ];
  });
}
