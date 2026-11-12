import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { decodeLosslessContext, encodeLosslessContext, LOSSLESS_CONTEXT_FORMAT } from "./losslessContextEncoding.js";

export const SCIENTIFIC_REPAIR_CONTEXT_LABEL = "LOSSLESS_SCIENTIFIC_REPAIR_CONTEXT";
export const SCIENTIFIC_REPAIR_AUTHORING_LABEL = "RESPONSE_STRUCTURE_AUTHORING";
export const SCIENTIFIC_REPAIR_DIAGNOSTIC_LOCATION = `REJECTED_RESPONSE_DIAGNOSTIC_LOCATION ${SCIENTIFIC_REPAIR_CONTEXT_LABEL}.REJECTED_RESPONSE_DIAGNOSTIC (complete exact decoded diagnostic, not accepted evidence)`;
export const SCIENTIFIC_REPAIR_CONTEXT_INSTRUCTIONS = `Joint scientific correction context: ${SCIENTIFIC_REPAIR_CONTEXT_LABEL} losslessly encodes two complete named sections. AUTHORITIES is the complete supplied artifact representation array, not a separate data field. REJECTED_RESPONSE_DIAGNOSTIC is the complete unaccepted diagnostic including every earlier answer and patch in scientificRepairHistory. References to these section names mean their decoded fields. Sharing identical values preserves all text and roles; rejected responses and downgrade diagnostics never become accepted scientific evidence. No extra calls or capacity credit.`;
export const SCIENTIFIC_REPAIR_CONTEXT_V2_INSTRUCTIONS = `Joint scientific correction context v2: ${SCIENTIFIC_REPAIR_CONTEXT_LABEL} losslessly encodes three COMPLETE named sections: AUTHORITIES (the supplied artifact representation array), REJECTED_RESPONSE_DIAGNOSTIC (the exact unaccepted diagnostic and every prior answer/patch), and RESPONSE_STRUCTURE (the complete unchanged answer template including all identity directories). References to those names mean their decoded fields. ${SCIENTIFIC_REPAIR_AUTHORING_LABEL} is an exact literal projection of the current wireShape, contentSchema, fields and available diagnostic/retry forms for convenient authoring; it is NOT a substitute for reading the complete RESPONSE_STRUCTURE and its directories. Do not copy directory or transport metadata into the scientific answer. Shared values preserve all text and their distinct roles; rejected answers never become accepted evidence. No extra calls, truncated history or capacity credit.`;
export interface ScientificRepairPromptSections {
  AUTHORITIES: unknown[];
  REJECTED_RESPONSE_DIAGNOSTIC: Record<string, unknown>;
  RESPONSE_STRUCTURE?: Record<string, unknown>;
}
export function scientificRepairAuthoringProjection(template: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(["wireShape", "contentSchema", "fields", "diagnosticShape", "retryShape"]
    .filter(key => Object.hasOwn(template, key)).map(key => [key, template[key]]));
}
export function scientificRepairContextBinding(sections: ScientificRepairPromptSections) {
  const fullTemplate = Object.hasOwn(sections, "RESPONSE_STRUCTURE");
  return { schemaVersion: fullTemplate ? "v4-scientific-repair-joint-context-v2" : "v4-scientific-repair-joint-context-v1", format: LOSSLESS_CONTEXT_FORMAT,
    sections: ["AUTHORITIES", "REJECTED_RESPONSE_DIAGNOSTIC", ...(fullTemplate ? ["RESPONSE_STRUCTURE"] : [])],
    sha256: createHash("sha256").update(JSON.stringify(sections)).digest("hex") };
}
/** New native correction packets only. Earlier literal and five-section packets retain their own readers. */
export function readScientificRepairPromptSections(prompt: string): ScientificRepairPromptSections | null {
  const lines = prompt.split("\n"), joint = lines.filter(line => line.startsWith(`${SCIENTIFIC_REPAIR_CONTEXT_LABEL} `));
  if (!joint.length) return null;
  if (joint.length !== 1 || lines.some(line => line.startsWith("AUTHORITIES ") || line.startsWith("REJECTED_RESPONSE_DIAGNOSTIC ")))
    throw new TypeError("Ambiguous complete scientific correction prompt sections.");
  const envelope = JSON.parse(joint[0].slice(SCIENTIFIC_REPAIR_CONTEXT_LABEL.length + 1));
  if (envelope?.format !== LOSSLESS_CONTEXT_FORMAT) throw new TypeError("Scientific correction requires its exact lossless context format.");
  const sections = decodeLosslessContext(envelope);
  const sectionKeys = sections && typeof sections === "object" ? Object.keys(sections).sort().join() : "";
  const fullTemplate = sectionKeys === "AUTHORITIES,REJECTED_RESPONSE_DIAGNOSTIC,RESPONSE_STRUCTURE";
  if (!sections || typeof sections !== "object" || Array.isArray(sections)
    || sectionKeys !== "AUTHORITIES,REJECTED_RESPONSE_DIAGNOSTIC" && !fullTemplate
    || !Array.isArray(sections.AUTHORITIES) || !sections.REJECTED_RESPONSE_DIAGNOSTIC
    || typeof sections.REJECTED_RESPONSE_DIAGNOSTIC !== "object" || Array.isArray(sections.REJECTED_RESPONSE_DIAGNOSTIC)
    || fullTemplate && (!sections.RESPONSE_STRUCTURE || typeof sections.RESPONSE_STRUCTURE !== "object" || Array.isArray(sections.RESPONSE_STRUCTURE)))
    throw new TypeError("Incomplete scientific correction prompt sections.");
  const authoring = lines.filter(line => line.startsWith(`${SCIENTIFIC_REPAIR_AUTHORING_LABEL} `));
  if (fullTemplate ? authoring.length !== 1 || lines.some(line => line.startsWith("RESPONSE_STRUCTURE "))
    || !isDeepStrictEqual(JSON.parse(authoring[0].slice(SCIENTIFIC_REPAIR_AUTHORING_LABEL.length + 1)),
      scientificRepairAuthoringProjection(sections.RESPONSE_STRUCTURE as Record<string, unknown>)) : authoring.length !== 0)
    throw new TypeError("Scientific correction authoring projection must exactly match its complete decoded response template.");
  return sections as unknown as ScientificRepairPromptSections;
}

export const LOSSLESS_RESEARCH_CONTEXT_LABEL = "LOSSLESS_RESEARCH_CONTEXT";
export const LOSSLESS_RESEARCH_CONTEXT_INSTRUCTIONS = "Joint context: LOSSLESS_RESEARCH_CONTEXT encodes complete named sections using the declared lossless format. Its own decoded top-level keys are the authoritative list for this request: which sections appear varies by stage, by degraded delivery and by context recovery, so this description neither guarantees a section nor makes an absent one an error. Present in every request carrying this description: AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS is the original authority array; READ_MANIFEST states actual reading; OMITTED_IDENTITIES_NOT_READ is unread metadata; RESPONSE_STRUCTURE is the response template. Any other decoded key is named for its own role; MECHANICAL_SCOPE_PROJECTION_NOT_NEW_SCIENCE, where present and not null, is the unchanged mechanical scope. References to these names mean their decoded fields. Every section remains complete; sharing does not merge their roles or create scientific authority.";

/** This representation shares identical values across sections, never their authority. */
export function encodeResearchPromptSections(sections: Record<string, unknown>): string {
  return `${LOSSLESS_RESEARCH_CONTEXT_LABEL} ${JSON.stringify(encodeLosslessContext(sections))}`;
}

/** Read both immutable earlier line packets and the complete joint representation. */
export function readResearchPromptSection(prompt: string, label: string): unknown {
  const lines = prompt.split("\n"), direct = lines.filter(line => line.startsWith(`${label} `));
  const joint = lines.filter(line => line.startsWith(`${LOSSLESS_RESEARCH_CONTEXT_LABEL} `));
  if (direct.length > 1 || joint.length > 1) throw new TypeError("Ambiguous complete research prompt section.");
  const sections = joint.length ? decodeLosslessContext(JSON.parse(joint[0].slice(LOSSLESS_RESEARCH_CONTEXT_LABEL.length + 1))) : null;
  if (joint.length && (!sections || typeof sections !== "object" || Array.isArray(sections))) throw new TypeError("Invalid complete research prompt sections.");
  if (direct.length) {
    if (sections && typeof sections === "object" && Object.hasOwn(sections, label)) throw new TypeError("Ambiguous complete research prompt section.");
    const value: unknown = JSON.parse(direct[0].slice(label.length + 1));
    return label === "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS" ? decodeLosslessContext(value) : value;
  }
  if (joint.length !== 1) throw new TypeError(`Missing complete research prompt section ${label}.`);
  if (!sections || typeof sections !== "object" || Array.isArray(sections) || !Object.hasOwn(sections, label))
    throw new TypeError(`Missing complete decoded research prompt section ${label}.`);
  return sections[label];
}
