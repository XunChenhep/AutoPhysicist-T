import { createHash } from "node:crypto";
import { DEFAULT_OPERATION_TIMEOUT_MS } from "../../../shared/workflow-timeouts.mjs";

export interface V4ProgramPackage {
  files: Array<{ path: string; content: string }>;
  entryPoint: string;
  arguments: string[];
  requirements: string[];
  inputBindings: Array<{ dataNeedId: string; evidenceArtifactId: string; selector: string; relativePath: string }>;
  outputContracts: Array<{ id: string; relativePath: string; kind: string; claimIds: string[] }>;
  smokeChecks: Array<{ id: string; description: string; successCriterion: string }>;
}

export interface V4ExecutionInput {
  evidenceArtifactId: string;
  selector: string;
  relativePath: string;
  contentBase64: string;
  sha256: string;
}

export interface V4ExecutionSource {
  sessionId: string;
  stageId: "program_execution" | "computation_review";
  inputFingerprint: string;
  packageArtifactId: string;
  packageArtifactSha256: string;
  programPackage: V4ProgramPackage;
  inputs: V4ExecutionInput[];
  runtimeAmendment?: { artifactId: string; artifactSha256: string };
  programAmendment?: { basePackageArtifactId: string; basePackageArtifactSha256: string };
  hardDeadlineAt?: number;
}

export interface V4ExecutionLimits {
  attempts: number;
  timeoutMs: number;
  stdoutBytes: number;
  stderrBytes: number;
  outputBytes: number;
  outputFiles: number;
}

export const V4_EXECUTION_DEFAULT_LIMITS: Readonly<V4ExecutionLimits> = Object.freeze({
  attempts: 2, timeoutMs: DEFAULT_OPERATION_TIMEOUT_MS, stdoutBytes: 256 * 1024, stderrBytes: 256 * 1024, outputBytes: 8 * 1024 * 1024, outputFiles: 64,
});

export class V4ExecutionInputError extends Error {}
export class V4ExecutionConflictError extends Error {}

export function executionHash(bytes: string | Buffer): string { return createHash("sha256").update(bytes).digest("hex"); }
export function executionCanonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(executionCanonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${executionCanonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

export function executionRelativePath(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 200 || value.includes("\\") || value.startsWith("/")
    || value.split("/").some(segment => !segment || segment === "." || segment === ".." || /[\p{Cc}<>:"|?*]/u.test(segment)
      || /[. ]$/.test(segment) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))
    || value.split("/")[0].toLowerCase() === ".engine")
    throw new V4ExecutionInputError("Execution paths must be safe portable relative paths without links, aliases, or reserved engine names.");
  return value;
}

function record(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
function text(value: unknown): value is string { return typeof value === "string" && !!value.trim(); }
function onlyKeys(value: Record<string, unknown>, keys: string[], name: string): void {
  if (Object.keys(value).some(key => !keys.includes(key))) throw new V4ExecutionInputError(`${name} has unknown fields.`);
}
function strings(value: unknown): value is string[] { return Array.isArray(value) && value.every(text); }

export function validateExecutionLimits(value: V4ExecutionLimits): void {
  const ceilings: V4ExecutionLimits = { attempts: 10, timeoutMs: 60 * 60_000, stdoutBytes: 16 * 1024 * 1024,
    stderrBytes: 16 * 1024 * 1024, outputBytes: 256 * 1024 * 1024, outputFiles: 1024 };
  if (!record(value) || Object.keys(value).length !== Object.keys(ceilings).length
    || Object.entries(value).some(([key, item]) => !(key in ceilings) || typeof item !== "number" || !Number.isSafeInteger(item) || item < 1 || item > ceilings[key as keyof V4ExecutionLimits]))
    throw new V4ExecutionInputError("Execution limits must be explicit positive bounded integers.");
  // Exact base64 plus optional UTF-8 is stored in every immutable snapshot; reject
  // combinations that cannot fit the journal, before consuming any attempt.
  if (value.attempts * (Math.ceil((value.outputBytes + value.stdoutBytes + value.stderrBytes) * 10 / 3) + 1024 * 1024) > 64 * 1024 * 1024)
    throw new V4ExecutionInputError("Combined execution limits exceed the complete 64 MiB journal representation budget.");
}

/** Validate full supplied bytes only; no filesystem lookup, dependency installation or scientific inference. */
export function validateExecutionSource(value: V4ExecutionSource): V4ExecutionSource {
  if (!record(value) || !["program_execution", "computation_review"].includes(value.stageId) || !/^v4-[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value.sessionId) || value.sessionId.length > 160
    || !/^[a-f0-9]{64}$/.test(value.inputFingerprint) || !text(value.packageArtifactId) || !/^[a-f0-9]{64}$/.test(value.packageArtifactSha256))
    throw new V4ExecutionInputError("Execution requires exact current session, input fingerprint and accepted package artifact identity.");
  if (value.hardDeadlineAt !== undefined && (!Number.isSafeInteger(value.hardDeadlineAt) || value.hardDeadlineAt < 1))
    throw new V4ExecutionInputError("Execution task/stage hard deadline must be an exact timestamp.");
  if (value.runtimeAmendment !== undefined && (!record(value.runtimeAmendment) || !text(value.runtimeAmendment.artifactId)
    || !/^[a-f0-9]{64}$/.test(value.runtimeAmendment.artifactSha256))) throw new V4ExecutionInputError("Execution runtime amendment requires exact accepted artifact identity.");
  if (value.programAmendment !== undefined && (!record(value.programAmendment) || !text(value.programAmendment.basePackageArtifactId)
    || !/^[a-f0-9]{64}$/.test(value.programAmendment.basePackageArtifactSha256)
    || value.programAmendment.basePackageArtifactId === value.packageArtifactId || value.runtimeAmendment !== undefined))
    throw new V4ExecutionInputError("Scientific amendment execution requires a distinct candidate bound to the immutable original package.");
  if (value.stageId === "computation_review" && !value.programAmendment)
    throw new V4ExecutionInputError("Computation Review may execute only an explicit current-stage program amendment candidate.");
  const pkg = value.programPackage;
  if (!record(pkg)) throw new V4ExecutionInputError("A complete programPackage is required.");
  onlyKeys(pkg, ["files", "entryPoint", "arguments", "requirements", "inputBindings", "outputContracts", "smokeChecks"], "programPackage");
  if (!Array.isArray(pkg.files) || !pkg.files.length || pkg.files.length > 64 || !Array.isArray(pkg.inputBindings) || pkg.inputBindings.length > 64
    || !Array.isArray(pkg.outputContracts) || pkg.outputContracts.length > 64 || !Array.isArray(pkg.smokeChecks)
    || !strings(pkg.requirements) || !Array.isArray(pkg.arguments) || pkg.arguments.length > 64
    || pkg.arguments.some(arg => typeof arg !== "string" || arg.length > 4096 || arg.includes("\0")))
    throw new V4ExecutionInputError("Malformed or excessive package declarations.");
  const paths = new Set<string>();
  const addPath = (raw: unknown): string => {
    const name = executionRelativePath(raw);
    const key = name.toLowerCase();
    if ([...paths].some(other => other === key || other.startsWith(`${key}/`) || key.startsWith(`${other}/`)))
      throw new V4ExecutionInputError("Execution declarations contain duplicate, case-colliding or file/directory-colliding paths.");
    paths.add(key); return name;
  };
  let codeBytes = 0;
  for (const file of pkg.files) {
    if (!record(file) || typeof file.content !== "string" || !file.content.trim()) throw new V4ExecutionInputError("Every package file needs complete textual code/content.");
    onlyKeys(file, ["path", "content"], "package file");
    addPath(file.path); codeBytes += Buffer.byteLength(file.content, "utf8");
  }
  if (codeBytes > 128 * 1024) throw new V4ExecutionInputError("Complete code package exceeds the 128 KiB offline execution limit.");
  if (!pkg.files.some(file => file.path === executionRelativePath(pkg.entryPoint)) || !/\.py$/i.test(pkg.entryPoint))
    throw new V4ExecutionInputError("entryPoint must identify one exact declared Python file.");
  if (!Array.isArray(value.inputs) || value.inputs.length !== pkg.inputBindings.length) throw new V4ExecutionInputError("Every declared input requires exactly one bound byte payload.");
  for (const input of value.inputs) {
    if (!record(input)) throw new V4ExecutionInputError("Execution inputs must be complete byte-payload records.");
    onlyKeys(input, ["evidenceArtifactId", "selector", "relativePath", "contentBase64", "sha256"], "execution input");
  }
  let inputBytes = 0;
  for (const binding of pkg.inputBindings) {
    if (!record(binding) || !text(binding.dataNeedId) || !text(binding.evidenceArtifactId) || typeof binding.selector !== "string") throw new V4ExecutionInputError("Input bindings require exact evidence identity, selector and data-need id.");
    onlyKeys(binding, ["dataNeedId", "evidenceArtifactId", "selector", "relativePath"], "input binding");
    addPath(binding.relativePath);
    const matches = value.inputs.filter(input => input.evidenceArtifactId === binding.evidenceArtifactId && input.selector === binding.selector && input.relativePath === binding.relativePath);
    if (matches.length !== 1) throw new V4ExecutionInputError("Input bytes do not match the exact artifact, selector and relative path.");
    const input = matches[0];
    if (typeof input.contentBase64 !== "string" || input.contentBase64.length > 24 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(input.sha256)) throw new V4ExecutionInputError("Invalid bounded input byte payload.");
    const bytes = Buffer.from(input.contentBase64, "base64");
    if (bytes.toString("base64") !== input.contentBase64 || executionHash(bytes) !== input.sha256) throw new V4ExecutionInputError("Input byte hash or canonical base64 differs from its declaration.");
    inputBytes += bytes.length;
  }
  if (inputBytes > 16 * 1024 * 1024) throw new V4ExecutionInputError("Complete execution inputs exceed the explicit 16 MiB limit.");
  const ids = new Set<string>();
  for (const output of pkg.outputContracts) {
    if (!record(output) || !text(output.id) || !text(output.kind) || !strings(output.claimIds) || ids.has(output.id)) throw new V4ExecutionInputError("Outputs require unique ids and explicit kind/claim bindings.");
    onlyKeys(output, ["id", "relativePath", "kind", "claimIds"], "output contract");
    ids.add(output.id); addPath(output.relativePath);
  }
  for (const check of pkg.smokeChecks) {
    if (!record(check) || !text(check.id) || !text(check.description) || !text(check.successCriterion)) throw new V4ExecutionInputError("Smoke checks are descriptions, not extra commands to execute.");
    onlyKeys(check, ["id", "description", "successCriterion"], "smoke check");
  }
  if (Buffer.byteLength(executionCanonical(pkg)) > 512 * 1024)
    throw new V4ExecutionInputError("The complete package declaration exceeds the 512 KiB execution preparation limit.");
  return structuredClone(value);
}
