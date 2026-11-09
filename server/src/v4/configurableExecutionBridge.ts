import path from "node:path";
import type { V4Controller } from "./controller.js";
import { createExecutionBridge } from "./executionBridge.js";
import { V4ExecutionStore, readExecutionFile, requireExecutionDirectory, requireExecutionSessionId } from "./executionStore.js";
import { executionHash, V4ExecutionConflictError, V4ExecutionInputError } from "./programPackage.js";
import { V4WorkspaceProjects, type V4ProjectExecutionConfig, type V4WorkspaceProject } from "./workspaceProjects.js";
import type { V4Session } from "./types.js";
import { validateExecutionIntent } from "./execution.js";

type Bridge = ReturnType<typeof createExecutionBridge>;
interface Location { rootPath: string; pythonExecutable: string }
export interface V4ExecutionConfiguration {
  schemaVersion: "v4-execution-configuration-v1";
  sessionId: string;
  configured: boolean;
  source: "project" | "environment" | "unconfigured";
  revision: number;
  configuration: V4ProjectExecutionConfig | null;
  effective: Location | null;
  pinnedAfterExecution: boolean;
  approvalRequired: false;
  isolation: "host_execution_not_sandboxed";
  automaticDependencyInstall: false;
  notice: string;
}
interface Options {
  projects: V4WorkspaceProjects;
  controller: Pick<V4Controller, "read" | "appendEvidence">;
  /** Existing environment configuration is a passive historical fallback, never an auto-detected interpreter. */
  legacy?: Location;
  /** Test injection only; routes must not accept a factory, process command or receipt from a caller. */
  bridgeFactory?: typeof createExecutionBridge;
}
function absolute(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > 4096
    || [...value].some(character => [0, 10, 13].includes(character.charCodeAt(0))) || !path.isAbsolute(value)) throw new V4ExecutionInputError(`${label} must be one explicit absolute local path.`);
  const resolved = path.resolve(value);
  if (resolved === path.parse(resolved).root) throw new V4ExecutionInputError(`${label} cannot be a filesystem root.`);
  return resolved;
}
const sameLocation = (a: Location, b: Location): boolean => a.rootPath === b.rootPath && a.pythonExecutable === b.pythonExecutable;

/** Persisted per-project interpreter/output routing over the exact existing approval and receipt bridge.
 * Constructors, configuration, previews and reads never start a process, install packages or reserve a run.
 * Once ANY execution journal exists, its root/interpreter cannot be rebound to reset its attempt allowance.
 */
export function createConfigurableExecutionBridge(options: Options) {
  const cache = new Map<string, { location: Location; bridge: Bridge }>();
  const configuring = new Set<string>();
  const active = new Map<string, number>();
  let disposed = false;
  const legacy = options.legacy ? { rootPath: absolute(options.legacy.rootPath, "Historical execution root"),
    pythonExecutable: absolute(options.legacy.pythonExecutable, "Historical interpreter") } : null;
  const required = async (id: string): Promise<{ project: V4WorkspaceProject | null; session: V4Session | null }> => {
    requireExecutionSessionId(id);
    const [project, session] = await Promise.all([options.projects.read(id), options.controller.read(id)]);
    if (!project && !session) throw new V4ExecutionInputError("No matching v4 workspace project exists.");
    if (session && session.stageProtocolId !== "manual-research-v1") throw new V4ExecutionInputError("Execution configuration requires a research protocol session.");
    return { project, session };
  };
  const location = (project: V4WorkspaceProject | null): Location | null => project?.executionConfig
    ? { rootPath: project.executionConfig.rootPath, pythonExecutable: project.executionConfig.pythonExecutable } : legacy;
  const journals = async (id: string, locations: Array<Location | null>) => {
    const result = [];
    const checked = new Set<string>();
    for (const selected of locations) if (selected && !checked.has(selected.rootPath)) {
      checked.add(selected.rootPath);
      const journal = await new V4ExecutionStore(selected.rootPath).read(id);
      if (journal) result.push(journal);
    }
    return result;
  };
  const configuration = async (id: string): Promise<V4ExecutionConfiguration> => {
    const { project } = await required(id), effective = location(project);
    const existing = await journals(id, [effective, legacy]);
    return { schemaVersion: "v4-execution-configuration-v1", sessionId: id, configured: effective !== null,
      source: project?.executionConfig ? "project" : legacy ? "environment" : "unconfigured",
      revision: project?.executionConfig?.revision ?? 0, configuration: project?.executionConfig ?? null, effective,
      pinnedAfterExecution: existing.length > 0 || project?.executionFence !== undefined, approvalRequired: false, isolation: "host_execution_not_sandboxed", automaticDependencyInstall: false,
      notice: "Task Start/Continue permits bounded execution of the exact accepted code and inputs using the configured interpreter and workspace. Reads and configuration never run Python. Host execution is not a security sandbox; no dependency installation or network access is authorized. Existing journals cannot be moved or reset by changing settings." };
  };
  const getBridge = async (id: string, verifyInterpreter: boolean): Promise<Bridge> => {
    if (disposed) throw new V4ExecutionConflictError("Execution routing is disposed; reopen it before an explicit action.");
    if (configuring.has(id)) throw new V4ExecutionConflictError("Execution settings are changing; no process was launched.");
    const { project, session } = await required(id);
    if (!session) throw new V4ExecutionInputError("A draft cannot execute generated code before an accepted research package exists.");
    const selected = location(project);
    if (!selected) throw new V4ExecutionInputError("Choose an explicit Python interpreter and workspace using execution configuration before preparing an approval. No automatic interpreter selection or installation occurs.");
    if (project?.executionFence && !sameLocation(project.executionFence, selected))
      throw new V4ExecutionConflictError("Execution settings differ from the durable first-run fence; no new root or attempt budget was opened.");
    if (verifyInterpreter && project?.executionConfig) {
      const bytes = await readExecutionFile(selected.pythonExecutable, 128 * 1024 * 1024);
      if (executionHash(bytes) !== project.executionConfig.interpreterSha256)
        throw new V4ExecutionConflictError("The explicitly configured interpreter bytes changed. Reconfigure only before the first execution journal, or use a new project; no old approval was reused.");
    }
    const saved = cache.get(id);
    if (saved && sameLocation(saved.location, selected)) return saved.bridge;
    if (saved) { saved.bridge.dispose(); cache.delete(id); }
    const bridge = (options.bridgeFactory ?? createExecutionBridge)(options.controller, selected);
    cache.set(id, { location: selected, bridge });
    return bridge;
  };
  const operation = async <T>(id: string, verifyInterpreter: boolean, run: (bridge: Bridge) => Promise<T>): Promise<T> => {
    if (configuring.has(id)) throw new V4ExecutionConflictError("Execution configuration is changing.");
    active.set(id, (active.get(id) ?? 0) + 1);
    try { return await run(await getBridge(id, verifyInterpreter)); }
    finally { const count = (active.get(id) ?? 1) - 1; if (count) active.set(id, count); else active.delete(id); }
  };
  const pinApprovedRun = async (id: string, bridge: Bridge, input: Parameters<Bridge["run"]>[1]): Promise<void> => {
    validateExecutionIntent(input);
    let { project } = await required(id);
    const selected = location(project)!;
    if (project?.executionFence || (await journals(id, [selected, legacy])).length) return;
    const scope = await bridge.prepare(id); // Read-only exact-scope verification, never an interpreter probe.
    if (scope.scopeSha256 !== input.scopeSha256 || scope.interpreter.executable !== selected.pythonExecutable
      || scope.workspace.sessionRoot !== path.join(selected.rootPath, id))
      throw new V4ExecutionConflictError("Code, interpreter or output routing changed since approval; no execution was pinned or launched.");
    const current = await required(id);
    if (current.project?.revision !== project?.revision || !sameLocation(location(current.project)!, selected))
      throw new V4ExecutionConflictError("Project settings changed while verifying execution approval.");
    if (!project) project = await options.projects.create(path.dirname(selected.rootPath), id);
    // This shares the exact metadata CAS used by configure, closing the cross-runtime check/reserve race.
    await options.projects.update(id, project.revision, next => { next.executionFence = { ...selected, pinnedAt: Date.now() }; });
  };
  return {
    configuration,
    async configure(id: string, input: { expectedRevision: number; expectedConfigRevision: number; pythonExecutable: string; workspacePath: string }): Promise<V4ExecutionConfiguration> {
      if (disposed || configuring.has(id) || active.has(id)) throw new V4ExecutionConflictError("An execution action is active; inspect or interrupt it before changing paths.");
      if (!input || Object.keys(input).sort().join() !== "expectedConfigRevision,expectedRevision,pythonExecutable,workspacePath"
        || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
        || !Number.isSafeInteger(input.expectedConfigRevision) || input.expectedConfigRevision < 0)
        throw new V4ExecutionInputError("Execution configuration needs exact research/draft and configuration revisions plus explicit paths.");
      const pythonExecutable = absolute(input.pythonExecutable, "Python interpreter"), workspacePath = absolute(input.workspacePath, "Execution workspace");
      const selected = { pythonExecutable, rootPath: path.join(workspacePath, "autophysicist-output", "v4-executions") };
      configuring.add(id);
      try {
        const initial = await required(id);
        let project = initial.project;
        const session = initial.session;
        if (input.expectedRevision !== (session?.revision ?? project?.revision) || input.expectedConfigRevision !== (project?.executionConfig?.revision ?? 0))
          throw new V4ExecutionConflictError("The project or its execution configuration changed. Refresh before saving; no run was reserved.");
        if (project?.archived || session && (session.terminal || session.activeAttemptId || session.activeCommandKey || session.status === "running"))
          throw new V4ExecutionConflictError("Execution settings require an idle, nonterminal, unarchived checkpoint with no prepared API request.");
        if (project?.executionFence || (await journals(id, [location(project), legacy, selected])).length)
          throw new V4ExecutionConflictError("An execution journal already exists. Its interpreter, root and attempt budget are pinned; use its existing run/recovery controls, not new settings.");
        if (!await requireExecutionDirectory(workspacePath, false)) throw new V4ExecutionInputError("The chosen execution workspace must be an existing, non-linked directory.");
        const interpreter = await readExecutionFile(pythonExecutable, 128 * 1024 * 1024);
        if (!interpreter.length) throw new V4ExecutionInputError("The selected interpreter file is empty; it was not launched or replaced.");
        // Re-read after the potentially large local binary read, before the metadata CAS publication.
        const current = await required(id);
        if ((current.session?.revision ?? current.project?.revision) !== input.expectedRevision
          || current.project?.revision !== project?.revision || current.project?.executionFence
          || (await journals(id, [location(current.project), legacy, selected])).length)
          throw new V4ExecutionConflictError("Research or execution changed while configuring; no old approval can be reused.");
        if (!project) project = await options.projects.create(workspacePath, id);
        const config: V4ProjectExecutionConfig = { schemaVersion: "v4-project-execution-config-v1", revision: input.expectedConfigRevision + 1,
          pythonExecutable, interpreterSha256: executionHash(interpreter), workspacePath, rootPath: selected.rootPath,
          configuredAt: Date.now(), boundSessionRevision: session?.revision ?? null };
        await options.projects.update(id, project.revision, next => { next.executionConfig = config; next.workspacePath = workspacePath; });
        const old = cache.get(id); if (old) { old.bridge.dispose(); cache.delete(id); }
        return configuration(id);
      } finally { configuring.delete(id); }
    },
    async read(id: string) {
      const { project, session } = await required(id);
      if (!session || !location(project)) return null;
      return operation(id, false, bridge => bridge.read(id));
    },
    prepare(id: string) { return operation(id, true, bridge => bridge.prepare(id)); },
    run(id: string, input: Parameters<Bridge["run"]>[1]) { return operation(id, true, async bridge => { await pinApprovedRun(id, bridge, input); return bridge.run(id, input); }); },
    runForTask(id: string, input: { requestId: string }) { return operation(id, true, async bridge => {
      if (!input || Object.keys(input).join() !== "requestId") throw new V4ExecutionInputError("Task execution accepts only its unified Start/Continue request identity.");
      validateExecutionIntent({ requestId: input.requestId, scopeSha256: "0".repeat(64), executionIntent: "task_start_or_continue" });
      const replay = (await bridge.read(id))?.attempts.find(attempt => attempt.requestIdSha256 === executionHash(input.requestId));
      if (replay) return bridge.run(id, { requestId: input.requestId, scopeSha256: replay.scope.scopeSha256, executionIntent: "task_start_or_continue" });
      const scope = await bridge.prepare(id);
      const intent = { requestId: input.requestId, scopeSha256: scope.scopeSha256, executionIntent: "task_start_or_continue" as const };
      await pinApprovedRun(id, bridge, intent); return bridge.run(id, intent);
    }); },
    amendRuntimeBudget(id: string, input: Parameters<Bridge["amendRuntimeBudget"]>[1]) { return operation(id, true, bridge => bridge.amendRuntimeBudget(id, input)); },
    extend(id: string, input: Parameters<Bridge["extend"]>[1]) { return operation(id, false, bridge => bridge.extend(id, input)); },
    async snapshot(id: string) {
      const { project, session } = await required(id);
      return session && location(project) ? operation(id, false, bridge => bridge.snapshot(id)) : null;
    },
    recover(id: string, input: Parameters<Bridge["recover"]>[1]) { return operation(id, false, bridge => bridge.recover(id, input)); },
    cancel(id: string, input: Parameters<Bridge["cancel"]>[1]) { return operation(id, false, bridge => bridge.cancel(id, input)); },
    admit(id: string, input: Parameters<Bridge["admit"]>[1]) { return operation(id, false, bridge => bridge.admit(id, input)); },
    async interrupt(id: string, input: Parameters<Bridge["interrupt"]>[1]) {
      const { project, session } = await required(id);
      if (!session || !location(project)) return null;
      return operation(id, false, bridge => bridge.interrupt(id, input));
    },
    dispose() { disposed = true; for (const item of cache.values()) item.bridge.dispose(); cache.clear(); },
  };
}
