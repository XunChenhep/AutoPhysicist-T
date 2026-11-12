import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type express from "express";
import { requireSafeSessionId } from "./sessionIdentity.js";

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export class WorkflowRequestReceiptConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowRequestReceiptConflictError";
  }
}

export const handleWorkflowRequestReceiptConflict: express.ErrorRequestHandler = (error: unknown, _request, response, next) => {
  void _request;
  if (!(error instanceof WorkflowRequestReceiptConflictError) || response.headersSent) {
    next(error);
    return;
  }
  response.status(409).json({ error: error.message });
};

interface WorkflowRequestReceipt {
  schemaVersion: "autophysicist-workflow-request-receipt-v1";
  sessionId: string;
  requestIdSha256: string;
  payloadSha256: string;
  operation: string;
  status: "pending" | "completed" | "failed";
  createdAt: string;
  finishedAt?: string;
}

export interface ClaimedWorkflowRequest {
  replayed: boolean;
  complete(): Promise<void>;
  fail(): Promise<void>;
}

/** Tiny persistent receipts protect command replay without storing credentials or session bodies. */
export class DurableWorkflowRequestRegistry {
  private readonly activeSessionIds = new Set<string>();

  constructor(private readonly rootPath: string) {}

  async claim(input: {
    sessionId: string;
    requestId: string;
    operation: "messages" | "workflow_turn";
    payload: unknown;
  }): Promise<ClaimedWorkflowRequest> {
    const sessionId = requireSafeSessionId(input.sessionId);
    if (!input.requestId.trim()) throw new WorkflowRequestReceiptConflictError("A non-empty requestId is required.");
    if (this.activeSessionIds.has(sessionId)) {
      throw new WorkflowRequestReceiptConflictError("Another command is still running for this project. Inspect its checkpoint before sending another command.");
    }
    this.activeSessionIds.add(sessionId);
    const directory = path.resolve(this.rootPath, sessionId);
    const filePath = path.join(directory, `${hash(input.requestId)}.json`);
    const receipt: WorkflowRequestReceipt = {
      schemaVersion: "autophysicist-workflow-request-receipt-v1",
      sessionId,
      requestIdSha256: hash(input.requestId),
      payloadSha256: hash(canonicalJson({ operation: input.operation, payload: input.payload })),
      operation: input.operation,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    try {
      await mkdir(directory, { recursive: true });
      try {
        // Persist the claim before any provider call or workflow mutation. A crash leaves
        // pending evidence, which forbids automatic redispatch after restart.
        await writeFile(filePath, `${JSON.stringify(receipt)}\n`, { encoding: "utf8", flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        let existing: WorkflowRequestReceipt;
        try {
          existing = JSON.parse(await readFile(filePath, "utf8")) as WorkflowRequestReceipt;
        } catch {
          throw new WorkflowRequestReceiptConflictError("This requestId has an unreadable interrupted receipt. Inspect the saved checkpoint before issuing an intentional new action with a new requestId; nothing was executed again.");
        }
        if (!existing || typeof existing !== "object" || existing.schemaVersion !== receipt.schemaVersion || existing.sessionId !== sessionId ||
          existing.requestIdSha256 !== receipt.requestIdSha256 || existing.payloadSha256 !== receipt.payloadSha256 ||
          existing.operation !== receipt.operation) {
          throw new WorkflowRequestReceiptConflictError("This requestId already identifies a different command or payload. Refresh the project and use a new requestId for an intentional new action.");
        }
        if (existing.status !== "completed") {
          throw new WorkflowRequestReceiptConflictError("This requestId has an interrupted, failed, or still-pending command receipt. Inspect the saved checkpoint first; an intentional new action requires a new requestId. The prior command was not executed again.");
        }
        this.activeSessionIds.delete(sessionId);
        return { replayed: true, complete: async () => undefined, fail: async () => undefined };
      }
    } catch (error) {
      this.activeSessionIds.delete(sessionId);
      throw error;
    }
    let settled = false;
    const settle = async (status: "completed" | "failed"): Promise<void> => {
      if (settled) return;
      settled = true;
      const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporaryPath, `${JSON.stringify({ ...receipt, status, finishedAt: new Date().toISOString() })}\n`, "utf8");
        await rename(temporaryPath, filePath);
      } finally {
        this.activeSessionIds.delete(sessionId);
        await rm(temporaryPath, { force: true }).catch(() => undefined);
      }
    };
    return { replayed: false, complete: () => settle("completed"), fail: () => settle("failed") };
  }
}
