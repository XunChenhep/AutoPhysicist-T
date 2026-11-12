/** Offline protocol mechanics only. Synthetic upstream rows are not accepted research records. */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { V4_STAGE_IDS } from "../../src/v4/contract.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../../src/v4/manualResearchProtocol.js";
import { readResearchPromptSection } from "../../src/v4/losslessPromptSections.js";
import { decodeLosslessContext } from "../../src/v4/losslessContextEncoding.js";
import { providedResearchTestResult, researchFixtureInitialArtifacts, researchFixtureArtifact,
  researchFixtureRequest, researchFixtureReceipt } from "./v4ResearchFixture.js";
import { currentPolicyRequest, CURRENT_AUDIT_POLICY_BINDINGS, AUDIT_SCENARIO_BUDGET } from "./v4CurrentPolicyRequest.js";
import { OFFLINE_SOURCE_AUTHOR_STAGES, offlineSourceFixtureRequest } from "./v4OfflineSourceFixture.js";
import type { V4ProviderRequest } from "../../src/v4/types.js";
import type { V4PreparedInput } from "../../src/v4/stageProtocol.js";

export const OFFLINE_AUDIT_STAGES: readonly string[] = Object.freeze(
  V4_STAGE_IDS.filter(stage => !["reference_intake", "program_execution"].includes(stage)));
export const OFFLINE_AUDIT_LIMITATIONS = Object.freeze([
  "Synthetic fixture only; upstream artifacts are constructed, not accepted through controller validation.",
  "Initial author requests only; no correction, exhausted-budget, tool-follow-up or large-context scenario is covered.",
  "Reference Intake and Program Execution are local steps, not API author stages; this harness does not certify their real controller admission or execution.",
  "No actual model, network retrieval, computation, scientific independence or journal quality is tested.",
  "Controller acceptance is NOT tested: final-report body, derivation-final-review, materialization and durable transition checks can reject a protocol-accepted reply.",
  "Current creation policy bindings are tested separately against a controller request; synthetic budgets/history are not production state.",
  "Synthetic computation receipt, literature and figure coverage are incomplete; fixture failures must be distinguished from engine defects.",
]);
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export interface OfflineAuditPacket {
  request: V4ProviderRequest;
  prepared: V4PreparedInput;
  fixtureSha256: string;
}
type ProtocolFamily = "native_source_assessment" | "native_literature_assessment" | "research_author" | "unsupported";
const protocolFamily = (stage: string): ProtocolFamily => ["source_resolution_digest", "source_formula_ledger"].includes(stage)
  ? "native_source_assessment" : stage === "literature_survey" ? "native_literature_assessment"
    : OFFLINE_AUDIT_STAGES.includes(stage) ? "research_author" : "unsupported";
export type ReplayStatus = "not_requested" | "not_run" | "protocol_accepted" | "decode_rejected" | "validation_rejected" | "validator_error";
export interface OfflineAuditReport {
  schemaVersion: "v4-offline-audit-v1";
  synthetic: true;
  gateScope: "prepare_decode_protocol_validate_only";
  controllerAcceptance: "not_tested";
  stageId: string;
  protocolFamily: ProtocolFamily;
  supportedStages: readonly string[];
  limitations: readonly string[];
  policyBindings: typeof CURRENT_AUDIT_POLICY_BINDINGS;
  scenarioBudget: typeof AUDIT_SCENARIO_BUDGET;
  preparation: "passed" | "failed" | "not_run";
  structure: "passed" | "failed" | "not_run";
  replay: ReplayStatus;
  gatePassed: boolean;
  errors: string[];
  scientificDisposition: string | null;
  scientificStatuses: unknown[];
  protocolSha256: string;
  promptSha256: string | null;
  promptBytes: number | null;
  answerSha256: string | null;
  answerBytes: number | null;
  fixtureSha256: string | null;
  requestBinding: Record<string, unknown> | null;
  modelCapacity: unknown;
  codeFingerprint: { sha256: string; files: number; scope: string } | null;
}

export function offlineAuditExitCode(report: OfflineAuditReport): 0 | 1 { return report.gatePassed ? 0 : 1; }

export function emptyOfflineAuditReport(stageId: string, answerRequested = false): OfflineAuditReport {
  return { schemaVersion: "v4-offline-audit-v1", synthetic: true,
    gateScope: "prepare_decode_protocol_validate_only", controllerAcceptance: "not_tested", stageId, protocolFamily: protocolFamily(stageId),
    supportedStages: OFFLINE_AUDIT_STAGES, limitations: OFFLINE_AUDIT_LIMITATIONS,
    policyBindings: structuredClone(CURRENT_AUDIT_POLICY_BINDINGS), scenarioBudget: structuredClone(AUDIT_SCENARIO_BUDGET),
    preparation: "not_run", structure: "not_run", replay: answerRequested ? "not_run" : "not_requested",
    gatePassed: false, errors: [], scientificDisposition: null, scientificStatuses: [],
    protocolSha256: manualResearchProtocol.definitionSha256, promptSha256: null, promptBytes: null, answerSha256: null, answerBytes: null,
    fixtureSha256: null, requestBinding: null, modelCapacity: null, codeFingerprint: null };
}

export function prepareOfflineAudit(stageId: string): OfflineAuditPacket {
  if (!OFFLINE_AUDIT_STAGES.includes(stageId))
    throw new TypeError(`Unsupported audit author stage: ${stageId}. Reference Intake and Program Execution are local steps, not API author stages. Supported: ${OFFLINE_AUDIT_STAGES.join(", ")}`);
  if (OFFLINE_SOURCE_AUTHOR_STAGES.includes(stageId)) {
    const request = offlineSourceFixtureRequest(stageId);
    const prepared = manualResearchProtocol.prepare(request);
    request.preparedInput = prepared;
    return { request, prepared, fixtureSha256: sha(JSON.stringify(request.artifacts)) };
  }
  const artifacts = researchFixtureInitialArtifacts();
  // Match the identity-only Source contract used by native Idea requests. This is
  // explicitly synthetic receipt metadata, never evidence of an actual intake.
  for (const kind of ["source_resolution_digest", "source_formula_ledger"]) {
    const index = artifacts.findIndex(row => row.kind === kind), artifact = artifacts[index];
    artifacts[index] = researchFixtureArtifact(kind, { ...artifact.content, sourceReceipt: {
      inputArtifactId: artifacts[0].id, inputArtifactSha256: artifacts[0].sha256,
      notice: "Synthetic fixture identity only; not an executed Source intake or original text rereading.",
    } }, artifact.stageId, artifact.id);
  }
  for (const upstream of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf(stageId))) {
    if (upstream === "program_execution") artifacts.push(researchFixtureReceipt(artifacts));
    const result = providedResearchTestResult(currentPolicyRequest(researchFixtureRequest(upstream, artifacts)));
    for (const artifact of result.artifacts) artifacts.push(researchFixtureArtifact(artifact.kind, artifact.content, upstream));
  }
  const request = currentPolicyRequest(researchFixtureRequest(stageId, artifacts));
  const prepared = manualResearchProtocol.prepare(request);
  request.preparedInput = prepared;
  return { request, prepared, fixtureSha256: sha(JSON.stringify(artifacts)) };
}

/** Parse actual sections; mentioning their names in prose cannot satisfy this check. */
export function offlineAuditStructureIssues(prompt: string, family: ProtocolFamily = "research_author"): string[] {
  const issues: string[] = [];
  const required = family === "native_source_assessment"
    ? ["RESPONSE_STRUCTURE", "READ_MANIFEST", "SOURCE_RECEIPT", "COMPLETE_SOURCE_CHUNKS", "ACCEPTED_UPSTREAM_JSON", "SOURCE_REFERENCE_DIRECTORY"]
    : ["RESPONSE_STRUCTURE", "READ_MANIFEST"];
  const arrays = new Set(["READ_MANIFEST", "COMPLETE_SOURCE_CHUNKS", "ACCEPTED_UPSTREAM_JSON"]);
  for (const label of required) {
    try {
      const value = readResearchPromptSection(prompt, label);
      if (arrays.has(label) ? !Array.isArray(value) : !value || typeof value !== "object" || Array.isArray(value))
        issues.push(`${label} is not a structured ${arrays.has(label) ? "array" : "object"} section.`);
    } catch (error) { issues.push(`${label}: ${message(error)}`); }
  }
  if (family === "native_source_assessment") return issues;
  let authorities = false;
  for (const label of ["AUTHORITIES", "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS"]) {
    try {
      const value = readResearchPromptSection(prompt, label);
      if (Array.isArray(value) || Array.isArray(decodeLosslessContext(value))) authorities = true;
    }
    catch { /* Native and classic author envelopes use different authority labels. */ }
  }
  if (!authorities) issues.push("Missing or malformed native/classic authority array.");
  return issues;
}

/** The scientific verdict is observed, never rewritten into a technical acceptance rule. */
export function inspectOfflineAudit(packet: OfflineAuditPacket, rawAnswer?: string): OfflineAuditReport {
  const { request, prepared } = packet;
  const report = emptyOfflineAuditReport(request.stageId, rawAnswer !== undefined);
  report.preparation = "passed";
  report.promptSha256 = sha(prepared.prompt);
  report.promptBytes = Buffer.byteLength(prepared.prompt, "utf8");
  report.fixtureSha256 = packet.fixtureSha256;
  if (rawAnswer !== undefined) { report.answerSha256 = sha(rawAnswer); report.answerBytes = Buffer.byteLength(rawAnswer, "utf8"); }
  report.requestBinding = { sessionId: request.sessionId, attemptId: request.attemptId,
    inputFingerprint: request.inputFingerprint, kind: request.kind, subject: request.subject, syntheticIdentity: true };
  report.modelCapacity = request.manualProvider;
  report.errors = offlineAuditStructureIssues(prepared.prompt, report.protocolFamily);
  if (prepared.promptSha256 !== report.promptSha256 || prepared.inputBytes !== report.promptBytes)
    report.errors.push("Prepared prompt hash/byte binding does not match actual complete prompt.");
  report.structure = report.errors.length ? "failed" : "passed";
  if (report.errors.length) return report;
  if (rawAnswer === undefined) { report.gatePassed = true; return report; }
  let decoded;
  try { decoded = decodeManualResearchResponse(rawAnswer, request); }
  catch (error) { report.replay = "decode_rejected"; report.errors.push(message(error)); return report; }
  report.scientificDisposition = decoded.disposition;
  report.scientificStatuses = decoded.artifacts.map(row => row.content.status ?? null);
  try {
    const issues = manualResearchProtocol.validate(decoded, request);
    report.errors.push(...issues);
    report.replay = issues.length ? "validation_rejected" : "protocol_accepted";
    report.gatePassed = issues.length === 0;
  } catch (error) { report.replay = "validator_error"; report.errors.push(message(error)); }
  return report;
}

/** Actual audit-input identity, not the potentially stale generated release snapshot. */
export async function offlineAuditCodeFingerprint(): Promise<NonNullable<OfflineAuditReport["codeFingerprint"]>> {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  const names: string[] = [];
  async function visit(relative: string): Promise<void> {
    for (const item of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
      const name = `${relative}/${item.name}`;
      if (item.isSymbolicLink()) throw new Error(`Audit code must not be a symbolic link: ${name}`);
      if (item.isDirectory()) await visit(name);
      else if (/\.(?:ts|mts|mjs|json)$/.test(name)) names.push(name);
    }
  }
  await visit("server/src"); await visit("shared"); await visit("server/tests/offline-audit");
  names.push("workflow-definition.json", "server/tests/helpers/v4ResearchFixture.ts",
    "server/tests/helpers/v4CurrentPolicyRequest.ts", "server/tests/helpers/v4OfflineSourceFixture.ts", "server/tests/helpers/v4OfflineAuditHarness.ts");
  const entries = await Promise.all(names.sort().map(async name => ({ name, sha256: sha(await fs.readFile(path.join(root, name))) })));
  return { sha256: sha(JSON.stringify(entries)), files: entries.length,
    scope: "Exact local bytes: server/src, shared, workflow-definition.json, audit CLI/helpers and synthetic research fixture. Not a release/build compatibility proof." };
}

export async function runOfflineAudit(stageId: string, answerPath?: string): Promise<{ report: OfflineAuditReport; prompt?: string }> {
  let packet: OfflineAuditPacket;
  try { packet = prepareOfflineAudit(stageId); }
  catch (error) {
    const report = emptyOfflineAuditReport(stageId, answerPath !== undefined);
    report.preparation = "failed"; report.errors.push(message(error)); return { report };
  }
  let answer: string | undefined;
  if (answerPath !== undefined) {
    try { answer = await fs.readFile(answerPath, "utf8"); }
    catch (error) {
      const report = inspectOfflineAudit(packet);
      report.replay = "not_run"; report.gatePassed = false;
      report.errors.push(`Requested answer could not be read: ${message(error)}`);
      return { report, prompt: packet.prepared.prompt };
    }
  }
  return { report: inspectOfflineAudit(packet, answer), prompt: packet.prepared.prompt };
}
