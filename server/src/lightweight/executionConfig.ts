// The execution configuration of a task (service/execution-config.json; implementation plan M5, M11a item 5):
// the configured Python interpreter, the program working directory (inside the task's working/ directory),
// the program time limit and the output limit (standard output and standard error together). The service
// saves it (service/tasks.ts saveExecutionConfig); program execution (tools/python.ts) reads it before every
// run. A value the file does not name is the runtime default of the flow definition (runtimeDefaults.python).
import { RUNTIME_DEFAULTS } from "./runtimeDefaults.js";
import { StorageIoError, type FileRunStore } from "./store.js";

export const EXECUTION_CONFIG_PATH = "service/execution-config.json";
export const WORKING_DIRECTORY = "working";
/** The program time limit a task uses when its configuration names none (runtime default; 1 h). */
export const DEFAULT_PROGRAM_TIMEOUT_MS = RUNTIME_DEFAULTS.python.timeoutMs;
/** The output limit a task uses when its configuration names none (runtime default; 1 MiB). */
export const DEFAULT_PROGRAM_OUTPUT_BYTES = RUNTIME_DEFAULTS.python.outputBytes;
/** Ranges the configuration accepts (the time limit is the python.timeoutMs range of the tool, from 1 s). */
export const PROGRAM_TIMEOUT_RANGE = Object.freeze({ min: 1000, max: 86_400_000 });
export const PROGRAM_OUTPUT_RANGE = Object.freeze({ min: 1024, max: 64 * 1024 * 1024 });

/**
 * service/execution-config.json. outputBytes (M11a) is absent from configurations saved before M11a; they use the
 * default. pythonExecutable null: none chosen (program execution then uses the interpreter the settings detected).
 */
export interface ExecutionConfig {
  schemaVersion: 1; pythonExecutable: string | null; workingDirectory: string; timeoutMs: number; outputBytes?: number; savedAt: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const within = (value: unknown, range: { min: number; max: number }) => Number.isSafeInteger(value) && (value as number) >= range.min && (value as number) <= range.max;

/** The configuration a task without a saved one uses. */
export function defaultExecutionConfig(): ExecutionConfig {
  return { schemaVersion: 1, pythonExecutable: null, workingDirectory: WORKING_DIRECTORY, timeoutMs: DEFAULT_PROGRAM_TIMEOUT_MS, outputBytes: DEFAULT_PROGRAM_OUTPUT_BYTES, savedAt: null };
}

/**
 * The saved configuration read strictly (program execution): a missing file is the default; a file that cannot be read or
 * that holds no valid configuration is a StorageIoError (the run is then not started, and its result says why).
 */
export async function readExecutionConfigStrict(store: FileRunStore): Promise<ExecutionConfig & { saved: boolean }> {
  const stored = await store.readOptionalJson<unknown>(EXECUTION_CONFIG_PATH);
  if (stored === null) return { ...defaultExecutionConfig(), saved: false };
  const problem = !isRecord(stored) || stored.schemaVersion !== 1 ? "it is not an execution configuration (schemaVersion 1)"
    : !(stored.pythonExecutable === null || (typeof stored.pythonExecutable === "string" && stored.pythonExecutable.length > 0)) ? "pythonExecutable is neither null nor a path"
      : typeof stored.workingDirectory !== "string" || !stored.workingDirectory ? "workingDirectory is not a path"
        : !within(stored.timeoutMs, PROGRAM_TIMEOUT_RANGE) ? `timeoutMs is not an integer from ${PROGRAM_TIMEOUT_RANGE.min} to ${PROGRAM_TIMEOUT_RANGE.max}`
          : stored.outputBytes !== undefined && !within(stored.outputBytes, PROGRAM_OUTPUT_RANGE) ? `outputBytes is not an integer from ${PROGRAM_OUTPUT_RANGE.min} to ${PROGRAM_OUTPUT_RANGE.max}`
            : null;
  if (problem) throw new StorageIoError("read", EXECUTION_CONFIG_PATH, new Error(`${EXECUTION_CONFIG_PATH} cannot be used: ${problem}.`));
  const config = stored as unknown as ExecutionConfig;
  return { ...config, outputBytes: config.outputBytes ?? DEFAULT_PROGRAM_OUTPUT_BYTES, saved: true };
}
