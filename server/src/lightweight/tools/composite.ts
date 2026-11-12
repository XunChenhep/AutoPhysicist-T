// Joins tool executors (M11a): the source tools (tools/sources.ts) and program execution (tools/python.ts) serve the
// engine and the service's tools route as one executor. A request offers the union of their tools; each operation goes
// to the executor that carries out its tool; reconcile and the capability notes go to the executors that keep them.
import type { ProgramRunRecord } from "../executionRecords.js";
import type { ToolName } from "../toolRequests.js";
import type { ToolExecutor, ToolOperation, ToolResult } from "../toolRounds.js";

export class CompositeTools implements ToolExecutor {
  readonly tools: readonly ToolName[];

  constructor(private readonly executors: readonly ToolExecutor[]) {
    const tools: ToolName[] = [];
    for (const executor of executors) for (const name of executor.tools ?? []) if (!tools.includes(name)) tools.push(name);
    this.tools = Object.freeze(tools);
  }

  private executorOf(tool: ToolName): ToolExecutor | undefined { return this.executors.find(executor => executor.tools?.includes(tool)); }

  async execute(operation: ToolOperation): Promise<ToolResult> {
    const executor = this.executorOf(operation.tool);
    if (!executor) return { outcome: "failed", summary: `No executor of this service carries out ${operation.tool}; nothing was run.` };
    return executor.execute(operation);
  }

  async reconcile(operation: ToolOperation): Promise<ToolResult | null> {
    const executor = this.executorOf(operation.tool);
    return executor?.reconcile ? executor.reconcile(operation) : null;
  }

  async settleRecords(taskRoot: string): Promise<void> {
    for (const executor of this.executors) await executor.settleRecords?.(taskRoot).catch(() => undefined);
  }

  async capabilityNotes(taskRoot: string): Promise<Partial<Record<ToolName, string>>> {
    const notes: Partial<Record<ToolName, string>> = {};
    for (const executor of this.executors) if (executor.capabilityNotes) Object.assign(notes, await executor.capabilityNotes(taskRoot));
    return notes;
  }

  /** M12a review (finding 15): the final records the executors hold because they could not be written yet. */
  async heldExecutionRecords(taskRoot: string): Promise<readonly ProgramRunRecord[]> {
    const records: ProgramRunRecord[] = [];
    for (const executor of this.executors) records.push(...await executor.heldExecutionRecords?.(taskRoot).catch(() => []) ?? []);
    return records;
  }
}
