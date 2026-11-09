// The scripted raw-text author of the constructed 25-stage run (implementation plan M3 acceptance:
// "用脚本化原文提供方跑合成的 25 阶段（无工具）到 flow_complete，标为'构造'"). It returns raw text only;
// the engine splits it. Every answer is marked as a synthetic engine fixture and carries no research.
import { isManuscriptStage } from "../../../src/lightweight/researchRecords.js";
import { stageIndex, type StageId } from "../../../src/lightweight/stages.js";
import type { ProviderAnswer, ProviderRequest } from "../../../src/lightweight/types.js";
import { SYNTHETIC } from "./scriptedProvider.js";

export const CONSTRUCTED = "CONSTRUCTED RUN - SYNTHETIC ENGINE FIXTURE - NOT RESEARCH";

export function constructedNote(stageId: StageId): string { return `${CONSTRUCTED}\nResearch note after ${stageId}.\n`; }

/** A structured answer for a stage: body, research note, issues and revisions, and files in some stages. */
export function constructedAnswer(request: Pick<ProviderRequest, "stageId" | "callId">): ProviderAnswer {
  const number = stageIndex(request.stageId) + 1;
  let text = `${SYNTHETIC}\n\n# ${request.stageId}\n\n${CONSTRUCTED}: body of stage ${number} (call ${request.callId}).\n`;
  if (number % 5 !== 0) text += `=== AP:RESEARCH-NOTE ===\n${constructedNote(request.stageId)}`;
  if (number % 3 !== 0) text += `=== AP:ISSUES-AND-REVISIONS ===\nStage ${number}: no scientific content; fixture issue ${number}.\n`;
  if (number % 4 === 0) text += `=== AP:FILE stage-${number}/table.csv ===\nx,y\n${number},${number * number}\n=== AP:END-FILE ===\n`;
  if (isManuscriptStage(request.stageId)) text += `=== AP:MANUSCRIPT-FILE manuscript.tex ===\n% ${CONSTRUCTED}\n\\documentclass{revtex4-2}\n% stage ${number}\n=== AP:END-FILE ===\n`;
  return { text, finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
}
