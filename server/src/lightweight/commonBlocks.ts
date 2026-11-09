// Common texts of the flow definition and how they are wired to stage requests (charter 1.1, 12;
// shared/lightweight-flow/common/README.md). definition.json commonBlocks:
//   { "stages": { "<stageId>": ["honesty", ..., "format", "capabilities", "budget"] },
//     "wrapUpRequests": ["wrapup"] }
// A request of a stage carries, after the stage task text, the blocks listed for that stage in order;
// a wrap-up request carries the wrapUpRequests blocks after its capability statement. The engine fills
// the {{name}} placeholders a text actually contains from the values of the request (a text that
// names a value the engine does not have is a definition defect and throws). Nothing in these texts
// is read back from answers.
import { LIGHTWEIGHT_FLOW } from "../generated/lightweightFlow.generated.js";
import { isStageId, type StageId } from "./stages.js";

export interface CommonWiring {
  stages: Partial<Record<StageId, readonly string[]>>;
  wrapUpRequests: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const commonTexts = (): Readonly<Record<string, string>> => LIGHTWEIGHT_FLOW.commonTexts as Readonly<Record<string, string>>;
const definitionWiring = (): unknown => (LIGHTWEIGHT_FLOW as unknown as { commonBlocks?: unknown }).commonBlocks;

/** A common text of the definition, or null when the definition has no text of that name. */
export function commonTemplate(name: string): string | null {
  const text = commonTexts()[name];
  return typeof text === "string" ? text : null;
}

export function placeholdersOf(template: string): string[] {
  return [...new Set([...template.matchAll(/\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g)].map(match => match[1]))];
}

/**
 * Fills a common text with the values it names. Every placeholder must have a value (an unfilled
 * name is an error, never an empty string); values the text does not name are not passed to it.
 */
export function fillCommon(name: string, values: Readonly<Record<string, string | number>> = {}): string {
  const template = commonTemplate(name);
  if (template === null) throw new Error(`The flow definition has no common text ${name}.`);
  const missing = placeholdersOf(template).filter(key => !(key in values));
  if (missing.length) throw new Error(`Common text ${name} needs ${missing.map(key => `{{${key}}}`).join(", ")}, which the engine does not provide for this request.`);
  return template.replace(/\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g, (_match, key: string) => String(values[key])).replace(/\n+$/, "");
}

/** Every problem of a commonBlocks object: shape, stage ids and block names that are not common texts. */
export function commonWiringProblems(raw: unknown = definitionWiring()): string[] {
  if (raw === undefined) return [];
  if (!isRecord(raw)) return ["commonBlocks must be an object with stages and wrapUpRequests"];
  const problems: string[] = [];
  for (const key of Object.keys(raw)) if (key !== "stages" && key !== "wrapUpRequests") problems.push(`commonBlocks has an unknown key ${JSON.stringify(key)}`);
  const names = (value: unknown, where: string) => {
    if (!Array.isArray(value) || value.some(name => typeof name !== "string")) { problems.push(`${where} must be a list of common text names`); return; }
    for (const name of value as string[]) if (commonTemplate(name) === null) problems.push(`${where} names ${JSON.stringify(name)}, which is not a common text of the definition`);
    if (new Set(value).size !== value.length) problems.push(`${where} lists a block twice`);
  };
  if (raw.stages !== undefined) {
    if (!isRecord(raw.stages)) problems.push("commonBlocks.stages must be an object keyed by navigator stage id");
    else for (const [stageId, value] of Object.entries(raw.stages)) {
      if (!isStageId(stageId)) problems.push(`commonBlocks.stages has a key ${JSON.stringify(stageId)} that is not a navigator stage id`);
      names(value, `commonBlocks.stages.${stageId}`);
    }
  }
  if (raw.wrapUpRequests !== undefined) names(raw.wrapUpRequests, "commonBlocks.wrapUpRequests");
  return problems;
}

/** The wiring of the definition; empty when the definition has none (definitions before 0.1.0). */
export function commonWiring(): CommonWiring {
  const raw = definitionWiring();
  if (raw === undefined) return { stages: {}, wrapUpRequests: [] };
  const problems = commonWiringProblems(raw);
  if (problems.length) throw new Error(`definition.json commonBlocks cannot be used: ${problems.join("; ")}.`);
  const wiring = raw as { stages?: Record<string, string[]>; wrapUpRequests?: string[] };
  return { stages: (wiring.stages ?? {}) as CommonWiring["stages"], wrapUpRequests: wiring.wrapUpRequests ?? [] };
}

/** The blocks a request of this stage carries after the stage task text, in order. */
export function stageBlocks(stageId: StageId): readonly string[] { return commonWiring().stages[stageId] ?? []; }
