import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";

/** This is a payload domain, NOT a hash of the receipt, PDF, or response envelope. */
export const REPAIR_PAYLOAD_HASH_DOMAIN = "autophysicist-repair-target-payload-v1" as const;

export interface RepairTargetPayloadSnapshot {
  hashDomain: typeof REPAIR_PAYLOAD_HASH_DOMAIN;
  sessionId: string;
  targetRoute: string;
  artifacts: Array<{
    path: string;
    sourcePath?: string;
    byteSize: number;
    sha256: string;
    payloadSha256: string;
  }>;
  payloadSha256: string;
}

export interface RepairReceiptPayloadBinding {
  hashDomain: typeof REPAIR_PAYLOAD_HASH_DOMAIN;
  sessionId: string;
  repairId: string;
  packetSha256: string;
  targetRoute: string;
  before: RepairTargetPayloadSnapshot;
  after: RepairTargetPayloadSnapshot;
  changedArtifactPaths: string[];
}

export class CanonicalRepairNoChangeError extends Error {
  constructor(message = "Repair target produced no artifact or evidence delta; the repair attempt was not consumed. The existing authority and active repair remain pending.") {
    super(message);
    this.name = "CanonicalRepairNoChangeError";
  }
}

// Exact engine-owned wrapper fields only. Nested scientific records (including
// all their IDs, locators, coefficients, limitations and array order) are intact.
const ROOT_TRANSPORT_FIELDS = new Set([
  "repairReceipt", "canonicalRepairOperationScope", "pdfLatex", "pdfMarkdown",
  "latexTransport",
]);

// These stage writers materialize a fresh artifact-instance ID independently of
// API scientific contents. Do not treat that generated identity as a repair.
const ENGINE_ARTIFACT_ID_FILES = new Set([
  "research-contract.json", "data-need-check.json", "data-auto-acquisition.json",
  "data-intake-validation.json", "data-contract.json", "calculation-need-check.json",
  "computation-review.json", "evidence-ledger.json", "evidence-synthesis.json",
  "manuscript-review.json", "journal-fit-review.json", "final-report.json",
]);

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function canonicalRepairScientificPayload(value: unknown, artifactFileName = ""): string {
  let payload = value;
  let unwrapped = false;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    if (artifactFileName === "manuscript-draft.json" && record.apiArtifact &&
      record.paper && typeof record.paper === "object") {
      const paper = record.paper as Record<string, unknown>;
      // The API may legitimately omit full TeX from apiArtifact. paper.latex is
      // the accepted authorial text; regenerated styled .tex/.pdf are not deltas.
      return stableJson({
        apiArtifact: JSON.parse(canonicalRepairScientificPayload(record.apiArtifact)),
        authorialManuscriptLatex: paper.latex,
      });
    }
    // These are existing serialization wrappers, not arbitrary recursive keys.
    payload = record.artifactJson ?? record.apiArtifact ?? record;
    unwrapped = payload !== record;
  }
  const engineFields = new Set<string>();
  if (!unwrapped && ENGINE_ARTIFACT_ID_FILES.has(artifactFileName)) {
    ["id", "createdAt", "updatedAt", "generatedAt", "authorship"].forEach((key) => engineFields.add(key));
  }
  if (!unwrapped && ["research_target_contract.json", "research-contract.json"].includes(artifactFileName)) {
    engineFields.add("researchTargetAcceptanceId");
  }
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    payload = Object.fromEntries(Object.entries(payload as Record<string, unknown>)
      .filter(([key]) => !ROOT_TRANSPORT_FIELDS.has(key) && !engineFields.has(key)));
  }
  return stableJson(payload);
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function computeRepairTargetPayloadSha256(
  snapshot: Pick<RepairTargetPayloadSnapshot, "sessionId" | "targetRoute" | "artifacts">,
): string {
  return sha256(`${REPAIR_PAYLOAD_HASH_DOMAIN}\n${stableJson({
    sessionId: snapshot.sessionId,
    targetRoute: snapshot.targetRoute,
    artifacts: snapshot.artifacts.map(({ path: artifactPath, payloadSha256 }) => ({
      path: artifactPath, payloadSha256,
    })).sort((left, right) => left.path.localeCompare(right.path)),
  })}`);
}

/** Only declared canonical authorities are inspected; no recursive discovery. */
export function readRepairTargetPayloadSnapshot(input: {
  outputRoot: string;
  sessionId: string;
  targetRoute: string;
  artifactPaths: readonly string[];
  logicalArtifactPaths?: Readonly<Record<string, string>>;
}): RepairTargetPayloadSnapshot {
  const outputRoot = path.resolve(input.outputRoot);
  const artifacts: RepairTargetPayloadSnapshot["artifacts"] = [];
  for (const relativePath of [...new Set(input.artifactPaths)].sort()) {
    const absolutePath = path.resolve(outputRoot, relativePath);
    const relative = path.relative(outputRoot, absolutePath);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error(`Repair payload authority escaped the session root: ${relativePath}`);
    }
    let parent = path.dirname(absolutePath);
    while (parent.length >= outputRoot.length) {
      try {
        if (lstatSync(parent).isSymbolicLink()) throw new Error(`Repair payload authority has a symbolic link parent: ${relativePath}`);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      if (parent === outputRoot) break;
      parent = path.dirname(parent);
    }
    let fileStats;
    try { fileStats = lstatSync(absolutePath); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    if (!fileStats.isFile() || fileStats.isSymbolicLink()) {
      throw new Error(`Repair payload authority is not a regular file: ${relativePath}`);
    }
    const bytes = readFileSync(absolutePath);
    let scientificPayload: string | Buffer = bytes;
    let representation = "exact-bytes";
    if (/\.json$/i.test(relativePath)) {
      try {
        scientificPayload = canonicalRepairScientificPayload(JSON.parse(bytes.toString("utf8")), path.basename(relativePath));
        representation = "canonical-json";
      } catch (error) {
        // A broken pre-repair authority still has exact bytes; it may be the
        // defect being repaired. The stage's own acceptance parser gates after.
        if (!(error instanceof SyntaxError)) throw error;
        representation = "invalid-json-exact-bytes";
      }
    }
    artifacts.push({
      path: input.logicalArtifactPaths?.[relativePath] ?? relative.replace(/\\/g, "/"),
      ...(input.logicalArtifactPaths?.[relativePath] ? { sourcePath: relative.replace(/\\/g, "/") } : {}),
      byteSize: bytes.byteLength,
      sha256: sha256(bytes),
      payloadSha256: sha256(Buffer.concat([
        Buffer.from(`${REPAIR_PAYLOAD_HASH_DOMAIN}\n${representation}\n`, "utf8"),
        typeof scientificPayload === "string" ? Buffer.from(scientificPayload, "utf8") : scientificPayload,
      ])),
    });
  }
  const snapshot = {
    hashDomain: REPAIR_PAYLOAD_HASH_DOMAIN,
    sessionId: input.sessionId,
    targetRoute: input.targetRoute,
    artifacts,
  };
  return { ...snapshot, payloadSha256: computeRepairTargetPayloadSha256(snapshot) };
}

export function bindRepairReceiptPayload(input: {
  sessionId: string;
  repairId: string;
  packetSha256: string;
  targetRoute: string;
  before: RepairTargetPayloadSnapshot;
  after: RepairTargetPayloadSnapshot;
}): RepairReceiptPayloadBinding {
  for (const snapshot of [input.before, input.after]) {
    if (snapshot.hashDomain !== REPAIR_PAYLOAD_HASH_DOMAIN || snapshot.sessionId !== input.sessionId ||
      snapshot.targetRoute !== input.targetRoute ||
      snapshot.payloadSha256 !== computeRepairTargetPayloadSha256(snapshot)) {
      throw new Error("Repair Receipt payload baseline has stale or mismatched session/target/hash authority.");
    }
  }
  if (input.before.payloadSha256 === input.after.payloadSha256) throw new CanonicalRepairNoChangeError();
  const before = new Map(input.before.artifacts.map((artifact) => [artifact.path, artifact.payloadSha256]));
  const after = new Map(input.after.artifacts.map((artifact) => [artifact.path, artifact.payloadSha256]));
  const changedArtifactPaths = [...new Set([...before.keys(), ...after.keys()])]
    .filter((artifactPath) => before.get(artifactPath) !== after.get(artifactPath)).sort();
  return { hashDomain: REPAIR_PAYLOAD_HASH_DOMAIN, ...input, changedArtifactPaths };
}

export function isRepairReceiptPayloadBindingValid(value: unknown, expected: {
  sessionId?: string; repairId: string; packetSha256: string; targetRoute: string;
}): value is RepairReceiptPayloadBinding {
  if (!value || typeof value !== "object") return false;
  const binding = value as RepairReceiptPayloadBinding;
  if (binding.hashDomain !== REPAIR_PAYLOAD_HASH_DOMAIN || binding.repairId !== expected.repairId ||
    binding.packetSha256 !== expected.packetSha256 || binding.targetRoute !== expected.targetRoute ||
    expected.sessionId !== undefined && binding.sessionId !== expected.sessionId) return false;
  try {
    const verified = bindRepairReceiptPayload(binding);
    return JSON.stringify(binding.changedArtifactPaths) === JSON.stringify(verified.changedArtifactPaths);
  } catch { return false; }
}

// Stable canonical names from the stage writers. Historical runs, temporary
// candidates, rendering receipts and provider manifests cannot prove a repair.
export const REPAIR_TARGET_CANONICAL_FILES: Readonly<Record<string, readonly string[]>> = {
  "source-resolution": ["source_digest.json", "source_resolution.json"],
  "source-formula-ledger": ["source_formula_ledger.json"],
  "literature-survey": ["literature_survey.json", "literature-survey.json"],
  ideas: ["idea_report.json"],
  "novelty-context-check": ["novelty_context_check.json"],
  "research-target-contract": ["research_target_contract.json"],
  "research-contract": ["research-contract.json"],
  "data-need-check": ["data-need-check.json"],
  "data-auto-acquisition": ["data-auto-acquisition.json"],
  "data-intake-validation": ["data-intake-validation.json"],
  "data-upload-manifest": ["data_upload_manifest.json"],
  "data-contract": ["data-contract.json"],
  "derivation-plan": ["derivation-plan.json", "execution-plan.json"],
  plan: ["execution-plan.json"],
  "derivation-execution": ["derivation-execution.json"],
  derivation: ["top-derivation.json"],
  "theory-derivation-addendum": ["theory-derivation-addendum.json"],
  "derivation-review": ["derivation-review.json"],
  "calculation-need-check": ["calculation-need-check.json"],
  "program-data-preparation": ["program-data-preparation.json", "data_binding_manifest.json", "code_generation_handoff.json"],
  "programming-plan": ["programming-plan.json"],
  "program-planning-handoff": ["program-planning-handoff.json"],
  program: ["top-program.py", "top-program.ipynb"],
  // Execution evidence is the current run's declared/bound outputs, supplied
  // explicitly by the orchestrator; no program-check.json writer exists.
  "program-check": [],
  "computation-review": ["computation-review.json"],
  "evidence-synthesis": ["inventory/evidence-ledger.json", "evidence-synthesis.json"],
  "manuscript-draft": ["manuscript-draft.json"],
  "manuscript-review": ["manuscript-review.json"],
  "journal-fit-review": ["journal-fit-review.json"],
  "final-report": ["final-report.json"],
};
