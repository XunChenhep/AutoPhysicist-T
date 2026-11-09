// Shared lightweight settings and the new-task output root, with historical task lookup kept in place.
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { MODEL_PRICES_RELATIVE_PATH } from "../budget.js";
import { TASK_ID_PATTERN } from "../identity.js";

export interface LightweightPaths {
  /** app-data/lightweight */
  root: string;
  /** New tasks: APP_ROOT/output/runs when applicationRoot is supplied; the historical root for standalone callers. */
  tasks: string;
  /** Historical lightweight tasks, never migrated by a read or startup scan. */
  legacyTasks: string;
  /** app-data/lightweight/legacy: the overlay and the PDFs of legacy tasks (never app-data/v4). */
  legacy: string;
  /** app-data/lightweight/model-limits.json: model input limits the user declared (empty: none). */
  modelLimits: string;
  /**
   * app-data/lightweight/model-prices.json (M12a part B2, decision D13; budget.ts MODEL_PRICES_RELATIVE_PATH): the model prices the
   * user declared, by which the cost of the API calls is computed (absent or empty: none).
   */
  modelPrices: string;
  /** The same file as a path relative to root (the service writes it through a store on root). */
  modelPricesFile: string;
}

export function lightweightPaths(appDataRoot: string, applicationRoot?: string): LightweightPaths {
  // The application root is trusted configuration, not a model-supplied path. Resolve its authorized
  // directory mapping once; output/ and runs/ themselves must remain ordinary directories.
  const application = applicationRoot === undefined ? null : realpathSync.native(path.resolve(applicationRoot));
  let appData = path.resolve(appDataRoot);
  if (application !== null) {
    const relative = path.relative(path.resolve(applicationRoot!), appData);
    if (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) appData = path.join(application, relative);
  }
  const root = path.join(appData, "lightweight");
  const legacyTasks = path.join(root, "tasks");
  const tasks = application === null ? legacyTasks : path.join(application, "output", "runs");
  assertPlainTaskRoot(tasks);
  const modelPrices = path.join(appData, ...MODEL_PRICES_RELATIVE_PATH.split("/"));
  return { root, tasks, legacyTasks, legacy: path.join(root, "legacy"), modelLimits: path.join(root, "model-limits.json"),
    modelPrices, modelPricesFile: path.relative(root, modelPrices).split(path.sep).join("/") };
}

/** Rechecked before creating/listing/resolving tasks: an output-root junction cannot redirect writes. */
export function assertPlainTaskRoot(root: string): void {
  const resolved = path.resolve(root);
  const base = path.parse(resolved).root;
  let current = base;
  for (const part of path.relative(base, resolved).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const info = lstatSync(current);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Task directory boundary is not an ordinary directory: ${current}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      // Later components cannot exist until their ordinary parent is created.
      return;
    }
  }
}

/** A duplicate id cannot silently select a different task, even if one copy is incomplete. */
export class TaskLocationConflict extends Error {
  constructor(readonly taskId: string) { super(`Lightweight task ${taskId} exists in more than one task root; neither copy was selected or changed.`); this.name = "TaskLocationConflict"; }
}

/** Thrown for a task id that is not lw-<uuid> or a task that does not exist (HTTP 404; not a flow check). */
export class TaskNotFound extends Error {
  constructor(readonly taskId: string) { super(`No lightweight task ${JSON.stringify(taskId)}.`); this.name = "TaskNotFound"; }
}

export const isTaskId = (value: unknown): value is string => typeof value === "string" && TASK_ID_PATTERN.test(value);
