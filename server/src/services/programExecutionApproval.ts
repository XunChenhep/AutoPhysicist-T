import { createHash, randomUUID } from "node:crypto";
import type {
  ResearchProgramExecutionApprovalReceipt,
  ResearchProgramExecutionApprovalRequest,
  ResearchProgramFileArtifact,
  ResearchWorkflowState,
} from "../types.js";

export interface ProgramExecutionApprovalTarget {
  programId: string;
  packageSha256: string;
}

export interface ExplicitProgramExecutionApprovalInput {
  approved?: unknown;
  programId?: unknown;
  packageSha256?: unknown;
}

const SHA256_PATTERN = /^[a-f0-9]{64}$/;

function executionFileBytes(content: string): Buffer {
  return Buffer.from(content.endsWith("\n") ? content : `${content}\n`, "utf8");
}

/**
 * Hash the exact Python source package written by the execution harness. Paths and
 * final UTF-8 bytes are length-framed and sorted, so concatenation and array-order
 * ambiguities cannot authorize a different package.
 */
export function computeProgramExecutionPackageSha256(
  files: ReadonlyArray<Pick<ResearchProgramFileArtifact, "path" | "content">>,
): string {
  const packageFiles = files
    .filter((file) => typeof file.path === "string" && typeof file.content === "string" && file.content.trim())
    .map((file) => ({
      path: file.path.replace(/\\/g, "/"),
      content: executionFileBytes(file.content),
    }));
  const caseInsensitivePaths = new Set<string>();
  for (const file of packageFiles) {
    const collisionKey = file.path.toLowerCase();
    if (caseInsensitivePaths.has(collisionKey)) {
      throw new Error(`Cannot approve an execution package with a duplicate or case-colliding path: ${file.path}`);
    }
    caseInsensitivePaths.add(collisionKey);
  }
  const normalizedFiles = packageFiles
    .sort((left, right) => Buffer.compare(Buffer.from(left.path, "utf8"), Buffer.from(right.path, "utf8")));

  if (!normalizedFiles.length) {
    throw new Error("Cannot approve local execution because the selected Python package is empty.");
  }

  const hash = createHash("sha256");
  hash.update("autophysicist-python-execution-package-v1\0", "utf8");
  for (const file of normalizedFiles) {
    const pathBytes = Buffer.from(file.path, "utf8");
    hash.update(`${pathBytes.byteLength}:`, "ascii");
    hash.update(pathBytes);
    hash.update(`${file.content.byteLength}:`, "ascii");
    hash.update(file.content);
  }
  return hash.digest("hex");
}

export function buildProgramExecutionApprovalTarget(
  programId: string,
  files: ReadonlyArray<Pick<ResearchProgramFileArtifact, "path" | "content">>,
): ProgramExecutionApprovalTarget {
  const normalizedProgramId = programId.trim();
  if (!normalizedProgramId) {
    throw new Error("Cannot approve local execution because the selected program has no id.");
  }
  return {
    programId: normalizedProgramId,
    packageSha256: computeProgramExecutionPackageSha256(files),
  };
}

export function hasValidProgramExecutionApproval(
  workflow: Pick<ResearchWorkflowState, "programExecutionApprovalReceipts">,
  target: ProgramExecutionApprovalTarget,
): boolean {
  return (workflow.programExecutionApprovalReceipts ?? []).some(
    (receipt) =>
      receipt.schemaVersion === "autophysicist-program-execution-approval-receipt-v1" &&
      receipt.approvedBy === "user" &&
      receipt.programId === target.programId &&
      receipt.packageSha256 === target.packageSha256,
  );
}

export function setProgramExecutionAwaitingApproval(
  workflow: ResearchWorkflowState,
  target: ProgramExecutionApprovalTarget,
  requestedAt = new Date().toISOString(),
): ResearchProgramExecutionApprovalRequest {
  const existing = workflow.programExecutionApprovalRequest;
  const request: ResearchProgramExecutionApprovalRequest =
    existing?.programId === target.programId && existing.packageSha256 === target.packageSha256
      ? existing
      : {
          schemaVersion: "autophysicist-program-execution-approval-request-v1",
          status: "awaiting_approval",
          programId: target.programId,
          packageSha256: target.packageSha256,
          requestedAt,
        };
  workflow.programExecutionApprovalRequest = request;
  return request;
}

export function explicitProgramExecutionApprovalMatches(
  input: ExplicitProgramExecutionApprovalInput | undefined,
  target: ProgramExecutionApprovalTarget,
): boolean {
  return Boolean(
    input?.approved === true &&
      input.programId === target.programId &&
      input.packageSha256 === target.packageSha256,
  );
}

export function recordProgramExecutionApproval(
  workflow: ResearchWorkflowState,
  target: ProgramExecutionApprovalTarget,
  approvalSource: ResearchProgramExecutionApprovalReceipt["approvalSource"],
  approvedAt = new Date().toISOString(),
): ResearchProgramExecutionApprovalReceipt {
  const existing = (workflow.programExecutionApprovalReceipts ?? []).find(
    (receipt) =>
      receipt.programId === target.programId &&
      receipt.packageSha256 === target.packageSha256 &&
      receipt.approvedBy === "user",
  );
  if (existing) {
    workflow.programExecutionApprovalRequest = undefined;
    return existing;
  }

  const receipt: ResearchProgramExecutionApprovalReceipt = {
    schemaVersion: "autophysicist-program-execution-approval-receipt-v1",
    receiptId: randomUUID(),
    programId: target.programId,
    packageSha256: target.packageSha256,
    approvedAt,
    approvedBy: "user",
    approvalSource,
  };
  workflow.programExecutionApprovalReceipts = [
    ...(workflow.programExecutionApprovalReceipts ?? []),
    receipt,
  ];
  workflow.programExecutionApprovalRequest = undefined;
  return receipt;
}

export function normalizeProgramExecutionApprovalRequest(
  value: ResearchProgramExecutionApprovalRequest | undefined,
): ResearchProgramExecutionApprovalRequest | undefined {
  if (
    value?.schemaVersion !== "autophysicist-program-execution-approval-request-v1" ||
    value.status !== "awaiting_approval" ||
    !value.programId?.trim() ||
    !SHA256_PATTERN.test(value.packageSha256 ?? "") ||
    !Number.isFinite(Date.parse(value.requestedAt ?? ""))
  ) {
    return undefined;
  }
  return { ...value, programId: value.programId.trim() };
}

export function normalizeProgramExecutionApprovalReceipts(
  values: ResearchProgramExecutionApprovalReceipt[] | undefined,
): ResearchProgramExecutionApprovalReceipt[] {
  const byReceiptId = new Map<string, ResearchProgramExecutionApprovalReceipt>();
  for (const value of values ?? []) {
    if (
      value?.schemaVersion !== "autophysicist-program-execution-approval-receipt-v1" ||
      !value.receiptId?.trim() ||
      !value.programId?.trim() ||
      !SHA256_PATTERN.test(value.packageSha256 ?? "") ||
      !Number.isFinite(Date.parse(value.approvedAt ?? "")) ||
      value.approvedBy !== "user" ||
      !["workflow_continue", "manual_endpoint"].includes(value.approvalSource)
    ) {
      continue;
    }
    byReceiptId.set(value.receiptId, {
      ...value,
      receiptId: value.receiptId.trim(),
      programId: value.programId.trim(),
    });
  }
  return [...byReceiptId.values()].sort((left, right) => left.approvedAt.localeCompare(right.approvedAt));
}
