import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
/** Creation-time limits for the explicit human-mediated validation profile, not provider HTTP timeouts. */
export const MANUAL_RESEARCH_PROTOCOL_ID = "manual-research-v1";
export const MANUAL_RESEARCH_LIMITS = Object.freeze({ ...WORKFLOW_DEFINITION.forwardWorkflow.manualValidationLimits });
export const MANUAL_RESEARCH_SEED_BYTES = 32 * 1024 * 1024;
export const MANUAL_RESEARCH_RESPONSE_BYTES = 512 * 1024;
export const MANUAL_RESEARCH_EVIDENCE_BYTES = 4 * 1024 * 1024;
export const MANUAL_RESEARCH_EVIDENCE_COUNT = 64;

/** An operator action can pause a stage before reserving an author call; it is not a science verdict. */
export class V4OperatorActionRequired extends Error {
  constructor(message: string) { super(message); this.name = "V4OperatorActionRequired"; }
}
