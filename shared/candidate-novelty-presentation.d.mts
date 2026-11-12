interface CandidateNoveltyPresentationWorkflow {
  candidateNoveltyClosure?: { status: string };
  pendingValidationGateDecision?: {
    gateId: string;
    continueStage: string;
    recommendedRoute: string;
    maxAutomaticRepairRounds: number;
    automaticRepairRounds: number;
  };
  sourceDigestJsonPath?: string;
  sourceDigestMarkdownPath?: string;
  sourceDigestPdfPath?: string;
  sourceFormulaLedgerJsonPath?: string;
  sourceFormulaLedgerMarkdownPath?: string;
  sourceFormulaLedgerPath?: string;
  literatureSurveyJsonPath?: string;
  literatureSurveyMarkdownPath?: string;
  literatureSurveyPdfPath?: string;
  ideas?: unknown[];
}
export function candidateNoveltyControlHint(workflow?: CandidateNoveltyPresentationWorkflow): string | null;
export function candidateNoveltyMechanicalControl(workflow: CandidateNoveltyPresentationWorkflow | undefined, content: string): boolean;
export function candidateNoveltyArtifactIsCurrent(workflow: CandidateNoveltyPresentationWorkflow | undefined, kind: string | undefined): boolean;
export function candidateNoveltyClosureStage(
  workflow: CandidateNoveltyPresentationWorkflow | undefined,
  stageId: string,
  sourceAvailable: boolean,
): { status: "done" | "skipped"; statusLabel: string } | null;
