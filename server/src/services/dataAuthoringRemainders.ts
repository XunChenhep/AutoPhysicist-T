import { isDeepStrictEqual } from "node:util";
import { dataPresentationAuthorResponse, type DataPresentationContext } from "../v4/dataPresentationContext.js";

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
export const DATA_AUTHOR_DECLARATIONS = new Set(["action", "read", "reason", "evidence", "issues", "blockingIssues", "boundaryComplete", "reviewComplete", "onExhaustion", "scientificReviewComplete"]);
export interface DataAuthoringRemainder { path: string; authoredValue: unknown }

/** Index only exact accepted copies or exact frozen identity mappings. Every
 * unmatched authored value remains visible, including unknown nested fields. */
export function dataAuthoringRemainders(accepted: Row, context: DataPresentationContext): DataAuthoringRemainder[] {
  const body = dataPresentationAuthorResponse(context), out: DataAuthoringRemainder[] = [];
  if (!body) return [{ path: "rawResponse", authoredValue: context.rawResponse }];
  const identity = (key: string, value: unknown, path: string, parent?: Row): unknown => {
    if (typeof value !== "string") return value;
    if (["evidenceIds", "evidenceArtifactIds", "nonNumericalEvidenceIds", "reviewedArtifactIds"].includes(key)) {
      // Match the native protocol's literal-ID precedence, including its exact
      // redundant A1:artifact-id spelling. Never treat free prose as evidence.
      if (context.artifactAliases.some(row => row.artifactId === value)) return value;
      const matches = context.artifactAliases.filter(row => row.ref === value || `${row.ref}:${row.artifactId}` === value);
      if (matches.length === 1) return matches[0].artifactId;
    }
    let field = ({ obligationIds: "obligationId", obligationId: "obligationId", inputIds: "dataNeedId", dataNeedId: "dataNeedId",
      disjointFromDataNeedIds: "dataNeedId", usableSelectors: "selector" } as Record<string, string>)[key];
    // These are the exact native derivation slots. A similarly named unknown
    // field is still unmatched original content, not permission to rewrite it.
    if (/^steps\[\d+\]\.assumptionIds(?:\[\d+\])?$/.test(path)) field = "dependencyId";
    if (/^(?:steps\[\d+\]|analysis\.sourceUseAssessments\[\d+\])\.sourceEntryIds(?:\[\d+\])?$/.test(path)
      || /^analysis\.sourceDependencyClosure\[\d+\]\.sourceEntryId$/.test(path)
      || /^stepResults\[\d+\]\.conditionalSources\[\d+\]\.sourceEntryId$/.test(path)) field = "sourceEntryId";
    if (/^(?:steps|stepResults|calculations)\[\d+\]\.claimIds(?:\[\d+\])?$/.test(path)) field = "claimId";
    if (/^(?:analysis\.(?:coverageManifest|sourceUseAssessments)|stepResults|planStepAssessments)\[\d+\]\.planStepId$/.test(path)
      || /^analysis\.sourceDependencyClosure\[\d+\]\.downstreamUses(?:\[\d+\])?$/.test(path)) field = "planStepId";
    if (/^calculations\[\d+\]\.requiredDataNeedIds(?:\[\d+\])?$/.test(path)) field = "dataNeedId";
    if (/^unresolvedObligations(?:\[\d+\])?$/.test(path)) field = "obligationId";
    if (/^scopeChanges\[\d+\]\.id$/.test(path) && ["claim", "dependency"].includes(String(parent?.kind))) field = `${parent!.kind}Id`;
    const subjects = /^checks\[\d+\]\.subjectId$/.test(path) && context.stageId === "derivation_review"
      ? context.identityAliases.filter(row => ["sourceEntryId", "planStepId", "claimId", "dependencyId", "obligationId", "dataNeedId"].includes(row.field))
      : context.identityAliases.filter(row => row.field === (key === "subjectId" ? "dataNeedId" : field));
    if (subjects.some(row => row.value === value)) return value;
    const matches = [...new Set(subjects.filter(row => row.ref === value).map(row => row.value))];
    return matches.length === 1 ? matches[0] : value;
  };
  const compare = (source: unknown, target: unknown, path: string, key: string, depth = 0, parent?: Row): void => {
    if (isDeepStrictEqual(source, target) || isDeepStrictEqual(identity(key, source, path, parent), target)) return;
    if (depth > 64) { out.push({ path, authoredValue: structuredClone(source) }); return; }
    if (!Array.isArray(source) && Array.isArray(target) && target.length === 1) {
      compare(source, target[0], path, key, depth + 1, parent); return;
    }
    if (Array.isArray(source) && Array.isArray(target) && source.length === target.length) {
      source.forEach((item, index) => compare(item, target[index], `${path}[${index}]`, key, depth + 1, parent)); return;
    }
    if (record(source) && record(target)) {
      for (const [child, value] of Object.entries(source)) {
        if (child === "sourceRef") {
          const matches = context.identityAliases.filter(row => row.field === "sourceIdentity" && row.ref === value);
          if (matches.length === 1 && matches[0].value === target.sourceIdentity) continue;
        }
        compare(value, target[child], `${path}.${child}`, child, depth + 1, source);
      }
      return;
    }
    out.push({ path, authoredValue: structuredClone(source) });
  };
  for (const [key, value] of Object.entries(body)) if (!DATA_AUTHOR_DECLARATIONS.has(key)) compare(value, accepted[key], key, key);
  return out;
}
