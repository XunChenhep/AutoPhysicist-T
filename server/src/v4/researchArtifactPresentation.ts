import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { renderResearchArtifactJsonAsLatex } from "../services/sourceAuthorityLatexRenderer.js";
import type { AuthorProfile } from "../types.js";
import { isManuscriptArticleContent, renderManuscriptArticle } from "./manuscriptArticlePresentation.js";
import type { ManuscriptFigureManifestEntry } from "./manuscriptFigureAssets.js";
import type { IdeaPresentationContext } from "./ideaPresentationContext.js";
import type { DataPresentationContext } from "./dataPresentationContext.js";
import type { SynthesisPresentationContext } from "./synthesisPresentationContext.js";

/** The machine-readable workflow owns both the artifact identity and the English reader-facing title. */
export const V4_PRESENTATION_STAGE_IDS: readonly string[] = Object.freeze(WORKFLOW_DEFINITION.forwardWorkflow.stages.map(stage => stage.id));
export function v4PresentationStage(stageId: string): { id: string; artifactKind: string; label: string } {
  const stage = WORKFLOW_DEFINITION.forwardWorkflow.stages.find(item => item.id === stageId);
  const label = WORKFLOW_DEFINITION.navigatorStages.find(item => item.id === stageId)?.label;
  if (!stage || stage.requiredArtifactKinds.length !== 1 || !label) throw new TypeError("No unique forward-workflow presentation binding exists for this stage.");
  return { id: stage.id, artifactKind: stage.requiredArtifactKinds[0], label };
}
export function renderV4ResearchArtifact(stageId: string, value: unknown, authors: AuthorProfile[] = [], figures: readonly ManuscriptFigureManifestEntry[] = [], ideaContext?: IdeaPresentationContext, dataContext?: DataPresentationContext, synthesisContext?: SynthesisPresentationContext): string {
  if (stageId === "manuscript_draft" && isManuscriptArticleContent(value)) return renderManuscriptArticle(value, authors, figures);
  return renderResearchArtifactJsonAsLatex(value, v4PresentationStage(stageId).label,
    ideaContext || dataContext || synthesisContext ? { ...(ideaContext ? { ideaContext } : {}), ...(dataContext?.stageId === stageId ? { dataContext } : {}),
      ...(synthesisContext?.stageId === stageId ? { synthesisContext } : {}) } : undefined);
}
