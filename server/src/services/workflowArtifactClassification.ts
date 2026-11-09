import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ResearchSession } from "../types.js";

export type WorkflowArtifactClass = "canonical" | "presentation" | "history_debug";

export interface WorkflowArtifactClassificationEntry {
  relativePath: string;
  artifactClass: WorkflowArtifactClass;
  reason: string;
  activeReference: boolean;
  stage: string;
  byteLength: number;
  modifiedAt: string;
}

export interface WorkflowArtifactClassificationManifest {
  schemaVersion: "autophysicist-artifact-classification-v1";
  sessionId: string;
  workflowRevision: number;
  generatedAt: string;
  outputRoot: string;
  policy: {
    defaultScientificHandoffClass: "canonical";
    presentationAutoLoaded: false;
    historyDebugAutoLoaded: false;
    filesMovedOrDeleted: false;
  };
  counts: Record<WorkflowArtifactClass, number>;
  entries: WorkflowArtifactClassificationEntry[];
}

export const ARTIFACT_CLASSIFICATION_MANIFEST_NAME = "artifact-classification.json";

const manifestLocks = new Map<string, Promise<void>>();
const COMPILE_OR_TEMPORARY_EXTENSIONS = new Set([
  ".aux",
  ".fdb_latexmk",
  ".fls",
  ".log",
  ".out",
  ".synctex.gz",
  ".toc",
  ".tmp",
  ".xdv",
]);
const GENERATED_PRESENTATION_STAGE_DIRECTORIES = new Set([
  "calculation-need-check",
  "claim-evidence-contract",
  "claim-reconciliation",
  "computation-review",
  "data-auto-acquisition",
  "data-contract",
  "data-intake-validation",
  "data-need-check",
  "derivation-execution",
  "derivation-plan",
  "derivation-review",
  "evidence-ledger",
  "evidence-synthesis",
  "final-report",
  "idea-report",
  "journal-fit-review",
  "literature-survey",
  "manuscript-draft",
  "manuscript-review",
  "novelty-context-check",
  "program-data-preparation",
  "program-planning-handoff",
  "programming-plan",
  "research-contract",
  "research-target-contract",
  "source-formula-ledger",
  "source-resolution",
  "theory-derivation-addendum",
]);

function normalizeRelativePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

/**
 * Transaction staging is intentionally colocated with canonical workflow output
 * so file promotion can stay on one filesystem. Those names are observable while
 * saveSession commits the matching workflow pointer, but they are never durable
 * artifacts and may disappear immediately after the save returns. Exclude them at
 * the classification materialization boundary rather than recording a transient
 * filesystem snapshot as history/debug authority.
 */
function isTransientArtifactTransactionPath(relativePath: string): boolean {
  const segments = normalizeRelativePath(relativePath).toLowerCase().split("/").filter(Boolean);
  return segments.some((segment) => {
    if (segment === ARTIFACT_CLASSIFICATION_MANIFEST_NAME) return false;
    if (segment.endsWith(".tmp")) return true;
    if (/\.(?:pending|backup|rollback|tmp)(?:-|\.|$)/.test(segment)) return true;
    return segment.startsWith(".") &&
      /(?:^|[.-])(?:pending|backup|rollback|tmp)(?:-|\.|$)/.test(segment);
  });
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function isArtifactPathKey(key: string): boolean {
  return (
    /(?:path|paths|file|files)$/i.test(key) ||
    /^(?:generatedFiles|inputFiles|outputFiles|figureFiles|rawFiles)$/i.test(key)
  );
}

function referenceClass(keyPath: string, absolutePath: string): WorkflowArtifactClass {
  const normalizedKey = keyPath.toLowerCase();
  const normalizedPath = normalizeRelativePath(absolutePath).toLowerCase();
  if (
    normalizedKey.includes("manuscriptfigurepaths") ||
    normalizedKey.includes("programrun.generatedfiles") ||
    normalizedKey.includes("manuscriptdrafttexpath")
  ) {
    return "canonical";
  }
  if (
    normalizedKey.includes("activerepairpacketpath") ||
    normalizedKey.includes("activerepairreceiptpath")
  ) {
    return "canonical";
  }
  if (
    normalizedKey.endsWith("pdfpath") ||
    normalizedKey.endsWith("markdownpath") ||
    normalizedPath.endsWith(".pdf")
  ) {
    return "presentation";
  }
  if (normalizedKey.endsWith("texpath") && !normalizedKey.includes("manuscriptdrafttexpath")) {
    return "presentation";
  }
  return "canonical";
}

function resolveReferencedOutputPath(
  workspacePath: string,
  outputRoot: string,
  rawPath: string,
): string | undefined {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\n") || trimmed.includes("\r")) return undefined;
  const normalized = trimmed.replace(/\\/g, "/");
  const candidate = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : normalized.startsWith("autophysicist-output/")
      ? path.resolve(workspacePath, trimmed)
      : path.resolve(outputRoot, trimmed);
  return isInside(outputRoot, candidate) ? candidate : undefined;
}

function collectActivePathClasses(
  session: ResearchSession,
  workspacePath: string,
  outputRoot: string,
): Map<string, { artifactClass: WorkflowArtifactClass; reason: string }> {
  const active = new Map<string, { artifactClass: WorkflowArtifactClass; reason: string }>();
  const priority: Record<WorkflowArtifactClass, number> = {
    history_debug: 1,
    presentation: 2,
    canonical: 3,
  };

  const record = (rawPath: string, keyPath: string): void => {
    const resolved = resolveReferencedOutputPath(workspacePath, outputRoot, rawPath);
    if (!resolved) return;
    const relativePath = normalizeRelativePath(path.relative(outputRoot, resolved));
    if (!relativePath || relativePath === ARTIFACT_CLASSIFICATION_MANIFEST_NAME) return;
    const artifactClass = referenceClass(keyPath, resolved);
    const previous = active.get(relativePath);
    if (!previous || priority[artifactClass] > priority[previous.artifactClass]) {
      active.set(relativePath, {
        artifactClass,
        reason:
          artifactClass === "canonical"
            ? "active_workflow_authority"
            : "active_human_readable_rendering",
      });
    }
  };

  const visit = (value: unknown, keyPath: string, inheritedPathKey = false): void => {
    if (typeof value === "string") {
      const key = keyPath.split(".").at(-1) ?? "";
      if (inheritedPathKey || isArtifactPathKey(key)) record(value, keyPath);
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, keyPath, inheritedPathKey);
      return;
    }
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const childPath = keyPath ? `${keyPath}.${key}` : key;
      visit(child, childPath, isArtifactPathKey(key));
    }
  };

  const workflow = session.workflow as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(workflow)) {
    if (isArtifactPathKey(key)) visit(value, `workflow.${key}`, true);
  }
  if (session.workflow.candidateNoveltyClosure?.status === "closed") {
    record(session.workflow.candidateNoveltyClosure.artifactPath, "workflow.candidateNoveltyClosure.artifactPath");
    const controlPath = resolveReferencedOutputPath(workspacePath, outputRoot, session.workflow.candidateNoveltyClosure.artifactPath);
    const control = controlPath && active.get(normalizeRelativePath(path.relative(outputRoot, controlPath)));
    if (control) control.reason = "active_internal_closure_control_not_scientific_evidence";
  }

  const visitSelected = (collectionKey: string, selectedIdKey: string): void => {
    const selectedId = typeof workflow[selectedIdKey] === "string" ? workflow[selectedIdKey] : undefined;
    const collection = Array.isArray(workflow[collectionKey]) ? workflow[collectionKey] as unknown[] : [];
    if (!selectedId) return;
    const selected = collection.find((entry) =>
      Boolean(entry && typeof entry === "object" && (entry as Record<string, unknown>).id === selectedId),
    );
    if (selected) visit(selected, `workflow.${collectionKey}.selected`);
  };
  visitSelected("plans", "selectedPlanId");
  visitSelected("derivations", "topDerivationId");
  visitSelected("dataArtifacts", "topDataId");
  visitSelected("programPlans", "topProgramPlanId");
  visitSelected("programs", "topProgramId");

  if (workflow.programRun && typeof workflow.programRun === "object") {
    visit(workflow.programRun, "workflow.programRun");
  }
  const activeObjectBindings = [
    ["claimEvidenceContract", "claimEvidenceContractJsonPath"],
    ["dataNeedCheck", "dataNeedCheckJsonPath"],
    ["dataAutoAcquisition", "dataAutoAcquisitionJsonPath"],
    ["dataIntakeValidation", "dataIntakeValidationJsonPath"],
    ["dataUploadManifest", "dataUploadManifestPath"],
    ["calculationNeedCheck", "calculationNeedCheckJsonPath"],
    ["computationReview", "computationReviewJsonPath"],
    ["evidenceLedger", "evidenceLedgerJsonPath"],
    ["claimReconciliation", "claimReconciliationJsonPath"],
    ["manuscriptReview", "manuscriptReviewJsonPath"],
    ["journalFitReview", "journalFitReviewJsonPath"],
    ["finalReport", "finalReportJsonPath"],
  ] as const;
  for (const [objectKey, pointerKey] of activeObjectBindings) {
    if (typeof workflow[pointerKey] === "string" && workflow[objectKey] && typeof workflow[objectKey] === "object") {
      visit(workflow[objectKey], `workflow.${objectKey}`);
    }
  }
  if (typeof workflow.programDataPreparationJsonPath === "string") {
    const preparationPath = resolveReferencedOutputPath(
      workspacePath,
      outputRoot,
      workflow.programDataPreparationJsonPath,
    );
    if (preparationPath) {
      record(
        path.join(path.dirname(preparationPath), "code_generation_handoff.json"),
        "workflow.codeGenerationHandoffJsonPath",
      );
      record(
        path.join(path.dirname(preparationPath), "data_binding_manifest.json"),
        "workflow.programDataBindingManifestPath",
      );
    }
  }
  return active;
}

function extensionForClassification(relativePath: string): string {
  const lower = relativePath.toLowerCase();
  return lower.endsWith(".synctex.gz") ? ".synctex.gz" : path.extname(lower);
}

export function inferWorkflowArtifactClassFromPath(sourcePath?: string): WorkflowArtifactClass {
  const normalized = normalizeRelativePath(sourcePath ?? "").toLowerCase();
  if (!normalized) return "canonical";
  if (
    normalized.includes("/workflow-history/") ||
    normalized.includes("/state-packs/") ||
    normalized.includes("/call-inputs/") ||
    normalized.includes("/artifact-store/runs/") ||
    normalized.includes("/artifact-access/") ||
    normalized.includes("/checkpoints/") ||
    normalized.endsWith(".render.tex") ||
    normalized.includes(".latex_body.render.tex") ||
    COMPILE_OR_TEMPORARY_EXTENSIONS.has(extensionForClassification(normalized))
  ) {
    return "history_debug";
  }
  if (
    normalized.includes("source-resolution/source-bundle/") ||
    normalized.includes("manuscript-draft/") && normalized.endsWith(".tex") ||
    normalized.includes("/figures/") || normalized.startsWith("figures/") ||
    (normalized.includes("/program/") || normalized.startsWith("program/")) && normalized.endsWith(".py")
  ) {
    return "canonical";
  }
  const pathSegments = normalized.split("/").filter(Boolean);
  const generatedPresentationPath = pathSegments.some((segment) =>
    GENERATED_PRESENTATION_STAGE_DIRECTORIES.has(segment),
  );
  if (
    (normalized.includes("autophysicist-output/") || generatedPresentationPath) &&
    (normalized.endsWith(".pdf") || normalized.endsWith(".tex"))
  ) {
    return "presentation";
  }
  return "canonical";
}

function classifyUnreferencedPath(relativePath: string): {
  artifactClass: WorkflowArtifactClass;
  reason: string;
} {
  const normalized = normalizeRelativePath(relativePath).toLowerCase();
  const inferred = inferWorkflowArtifactClassFromPath(normalized);
  if (
    normalized.endsWith(".pdf") ||
    normalized.endsWith(".tex") && !normalized.startsWith("source-resolution/source-bundle/")
  ) {
    return { artifactClass: "history_debug", reason: "stale_or_unreferenced_presentation" };
  }
  if (
    normalized.startsWith("source-resolution/source-bundle/") ||
    normalized.startsWith("data-auto-acquisition/raw/")
  ) {
    return { artifactClass: "canonical", reason: "registered_source_or_raw_evidence" };
  }
  return {
    artifactClass: "history_debug",
    reason: inferred === "history_debug" ? "operational_history_or_debug" : "not_referenced_by_current_workflow",
  };
}

async function listFilesRecursively(root: string): Promise<Array<{
  absolutePath: string;
  relativePath: string;
  byteLength: number;
  modifiedAt: string;
}>> {
  const files: Array<{
    absolutePath: string;
    relativePath: string;
    byteLength: number;
    modifiedAt: string;
  }> = [];
  const visit = async (directory: string): Promise<void> => {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      const relativePath = normalizeRelativePath(path.relative(root, absolutePath));
      if (isTransientArtifactTransactionPath(relativePath)) {
        continue;
      }
      if (entry.isDirectory()) {
        await visit(absolutePath);
      } else if (entry.isFile()) {
        if (
          relativePath === ARTIFACT_CLASSIFICATION_MANIFEST_NAME ||
          relativePath.startsWith(`${ARTIFACT_CLASSIFICATION_MANIFEST_NAME}.`)
        ) {
          continue;
        }
        const metadata = await fs.stat(absolutePath).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        });
        if (!metadata?.isFile()) continue;
        files.push({
          absolutePath,
          relativePath,
          byteLength: metadata.size,
          modifiedAt: metadata.mtime.toISOString(),
        });
      }
    }
  };
  await visit(root);
  return files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
}

async function withManifestLock<T>(manifestPath: string, task: () => Promise<T>): Promise<T> {
  const previous = manifestLocks.get(manifestPath) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => gate);
  manifestLocks.set(manifestPath, queued);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (manifestLocks.get(manifestPath) === queued) manifestLocks.delete(manifestPath);
  }
}

export async function syncWorkflowArtifactClassificationManifest(options: {
  workspacePath: string;
  session: ResearchSession;
}): Promise<{ manifest: WorkflowArtifactClassificationManifest; manifestPath: string } | undefined> {
  const workspacePath = path.resolve(options.workspacePath);
  const outputRoot = path.join(workspacePath, "autophysicist-output", options.session.id);
  try {
    const rootMetadata = await fs.stat(outputRoot);
    if (!rootMetadata.isDirectory()) return undefined;
  } catch {
    return undefined;
  }
  const manifestPath = path.join(outputRoot, ARTIFACT_CLASSIFICATION_MANIFEST_NAME);
  return withManifestLock(manifestPath, async () => {
    const active = collectActivePathClasses(options.session, workspacePath, outputRoot);
    const files = await listFilesRecursively(outputRoot);
    const entries = files.map((file): WorkflowArtifactClassificationEntry => {
      const activeClass = active.get(file.relativePath);
      const classification = activeClass ?? classifyUnreferencedPath(file.relativePath);
      return {
        relativePath: file.relativePath,
        artifactClass: classification.artifactClass,
        reason: classification.reason,
        activeReference: Boolean(activeClass),
        stage: file.relativePath.split("/")[0] || "root",
        byteLength: file.byteLength,
        modifiedAt: file.modifiedAt,
      };
    });
    const counts: Record<WorkflowArtifactClass, number> = {
      canonical: entries.filter((entry) => entry.artifactClass === "canonical").length,
      presentation: entries.filter((entry) => entry.artifactClass === "presentation").length,
      history_debug: entries.filter((entry) => entry.artifactClass === "history_debug").length,
    };
    const manifest: WorkflowArtifactClassificationManifest = {
      schemaVersion: "autophysicist-artifact-classification-v1",
      sessionId: options.session.id,
      workflowRevision: Math.max(0, Number(options.session.workflowRevision ?? 0) || 0),
      generatedAt: new Date().toISOString(),
      outputRoot: normalizeRelativePath(outputRoot),
      policy: {
        defaultScientificHandoffClass: "canonical",
        presentationAutoLoaded: false,
        historyDebugAutoLoaded: false,
        filesMovedOrDeleted: false,
      },
      counts,
      entries,
    };
    const temporaryPath = `${manifestPath}.${randomUUID()}.tmp`;
    await fs.writeFile(temporaryPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    try {
      await fs.rename(temporaryPath, manifestPath);
    } catch {
      await fs.rm(manifestPath, { force: true });
      await fs.rename(temporaryPath, manifestPath);
    }
    return { manifest, manifestPath };
  });
}
