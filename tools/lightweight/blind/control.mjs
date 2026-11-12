// Control of a blind instance through its API, recorded as operator input in the same step (M11a part B; M10b defects H3 and
// H11; blind-procedure.md sections 4 and 7). `blind.mjs control --run <R> --action <A> --task <lw-id> --note <why> ...` finds the
// instance of the run (run.json tasksRoot is <instance>/app-data/lightweight/tasks; its .lightweight-instance/blind-prepare-record.json
// must name this run), checks that the backend on the instance's port is this instance (GET /api/health: ready, its project root
// the instance, its release fingerprint the prepare record's; else BACKEND_UNREACHABLE or BACKEND_NOT_TARGET, nothing is sent and
// nothing recorded), sends the one call the action names with the release header (X-AutoPhysicist-Release: the prepare record's
// fingerprint, as the page does), and chains an operator input under the run lock whose record names the call (method, path, body),
// the response status, whether the instance accepted it, the run state it answered with and the engine events the call caused
// (their kinds and times, read from the task's run/events.jsonl before and after; never their texts). A call the instance refused
// (a status other than 2xx) or that gave no readable answer is recorded all the same (it reached the application, or may have) and
// the command then exits 1 (CONTROL_REFUSED, CONTROL_NO_ANSWER), naming the record. Before, each control call was a hand-written
// curl and its operator input a second step: an input the backend refused left no trace, and the inputs were recorded seconds after
// the engine events (M10b H11).
// M11a review fix, batch 9 (finding idx 21): that the input is recorded exactly once can be checked mechanically. Just before the call is
// sent the command writes its intent (run.mjs: control-intents/, named as evidence by the chain record), so a command killed after the
// send and before its record leaves a trace audit-final lists and the next control or operator-input chains. And the record names the
// engine's own record of the input (operatorEvents: the line of the task's run/events.jsonl that the call caused, its own event or the
// engine's rejection of it; an event the engine writes after a 202 answer is waited for, at most eventWaitMs), which audit-final
// reconciles with every operator event of the tasks root (operatorEvents.mjs): an input made past control (the page, a hand-written call)
// is found there unless operator-input --engine-event names it.
// M11a review fix, batch 10 (finding idx 15): the call is sent before its record is chained; when the chain append then fails (CHAIN_RACE,
// the run lock broken or bypassed; a disk error) the command no longer passes the append's own error on (whose CHAIN_RACE advice, "run the
// same command again", sent the call a second time): run.mjs controlNotChained says that the call was sent and how the instance answered,
// not to run the command again, writes the answer beside the intent (control-intents/outcome-*.json) and names how it is chained
// (CONTROL_NOT_CHAINED), or names the record when the intent is chained after all (CONTROL_CHAIN_FAILED).
// M12b preparation part A (coordinator ruling E2 (a); design M12b section 1.2 item 2): the exit adjust_budget carries the budget values the
// operator gives (BUDGET_OPTIONS: --request-limit, --cost-limit, --time-limit-ms, --reserve-requests, --reserve-cost, --reserve-time-ms; "none"
// for no limit), so a hard_budget pause (after D17 replaced an unreadable control.json, the request budget is the requests sent so far) is left
// through the harness, its intent written before the call and chained with it, like every other control. They are taken only with --action exit
// --exit adjust_budget, which needs at least one and never --model; anything else is INVALID_OPTION before anything is written, sent or recorded.
// The exit's body carries exactly the values given; the recorded answer keeps the budget values of the task view (answerSummary budget).
// M12b preparation part A, review fix batch 1 (finding idx 0): an option control knows but the action does not use (--model with auto-on or
// stop, --python with exit, --stage with exit, --exit with pause) was let through and dropped: the call was sent and chained without it. Each
// action now names the options it takes (CONTROL_ACTIONS: needs and takes, optionsTaken); any other is INVALID_OPTION before anything is
// written, sent or recorded. auto-on takes no --model: its call is { enabled: true } (the API's modelId of POST /tasks/:id/auto is not sent).
// M12b preparation part A, review fix batch 2 (finding idx 3, the rest of its suggested fix): --model went with every exit but adjust_budget, and
// the service passes an exit's modelId on to the engine, which reads it only for retry_after_config_change and retry_with_larger_model
// (engine.ts applyExit): exit continue_with_limitation --model <id> was sent and chained with the model in its body, and the model was not
// applied. --model is now taken only with those two exits (MODEL_EXITS); with any other it is INVALID_OPTION before anything is written,
// sent or recorded.
// No module of this directory runs anything on import.
import { promises as fs } from "node:fs";
import path from "node:path";
import { BlindError, ensure, instanceForTasksRoot, loopbackOrigin, nowIso, preparedTasksRoot, preparedTaskRoot, readJson, samePath, sha256, within } from "./common.mjs";
import { TASK_ID } from "./carry.mjs";
import { causedEvent, chainAccounts, expectsEvent, taskEventLines } from "./operatorEvents.mjs";
import { loadRun, recordOperatorControl } from "./run.mjs";

const RECORDS = ".lightweight-instance";
const STAGE_ID = /^[a-z][a-z_]{2,60}$/;
const EXIT_ID = /^[a-z][a-z_]{2,60}$/;
const CONTROL_TIMEOUT_MS = 60_000;
/** How long an accepted call's own event is waited for after the answer (resume and exit answer 202 and start their work after it). */
export const CONTROL_EVENT_WAIT_MS = 10_000;

/**
 * M12b preparation part A (E2 (a)): the budget values the exit adjust_budget takes (the engine's ExitInput, service.ts EXIT_BUDGET_FIELDS), by
 * the option that gives each. kind count: a non-negative safe integer written in digits (requests, milliseconds); amount: a non-negative decimal
 * number written in digits with at most one point (cost, in the currency of the declared prices); "none": null (no limit, no reserve).
 */
export const BUDGET_OPTIONS = Object.freeze([
  { option: "request-limit", key: "requestLimit", kind: "count" },
  { option: "cost-limit", key: "costLimit", kind: "amount" },
  { option: "time-limit-ms", key: "timeLimitMs", kind: "count" },
  { option: "reserve-requests", key: "writingReserveRequests", kind: "count" },
  { option: "reserve-cost", key: "writingReserveCost", kind: "amount" },
  { option: "reserve-time-ms", key: "writingReserveTimeMs", kind: "count" },
]);
/**
 * Review fix batch 2 (finding idx 3): the exits whose engine code reads a model, so the only ones --model goes with. engine.ts applyExit: the
 * case retry_after_config_change / retry_with_larger_model writes it as the author model (control.json modelId), or as the reviewer model at a
 * review stage that has one; exitInputProblem: retry_with_larger_model needs one. No other exit reads input.modelId (the service passes it on
 * with every exit, service.ts exit), so a model named with another exit would be sent and not applied.
 */
export const MODEL_EXITS = Object.freeze(["retry_after_config_change", "retry_with_larger_model"]);
/**
 * The options the control command knows (blind.mjs refuses any other). Which of them an action takes is optionsTaken's: control refuses
 * one the action does not take (review fix batch 1, finding idx 0), the budget values with any exit but adjust_budget and --model with any
 * exit but MODEL_EXITS (review fix batch 2, finding idx 3), so none is dropped unseen, by the harness or by the engine.
 */
export const CONTROL_OPTIONS = Object.freeze(["run", "action", "task", "note", "stage", "exit", "model", "python", "req", ...BUDGET_OPTIONS.map(item => item.option), "text", "goal-capture", "goal-capture-sha256"]);
/** The options every action takes: the run, the action, the task, the note, and the request the control is for (--req, recorded). */
const COMMON_OPTIONS = Object.freeze(["run", "action", "task", "note", "req"]);
const COUNT_TEXT = /^\d+$/, AMOUNT_TEXT = /^\d+(?:\.\d+)?$/;

/**
 * The budget values given (BUDGET_OPTIONS), checked: { key: value or null } in BUDGET_OPTIONS's order, only the options given. A value of
 * another form is INVALID_OPTION (nothing written, sent or recorded).
 */
export function budgetValues(options) {
  const values = {};
  for (const item of BUDGET_OPTIONS) {
    const given = options[item.option];
    if (given === undefined) continue;
    const text = typeof given === "string" ? given : null;
    if (text === "none") { values[item.key] = null; continue; }
    const number = text !== null && (item.kind === "count" ? COUNT_TEXT : AMOUNT_TEXT).test(text) ? Number(text) : NaN;
    ensure(item.kind === "count" ? Number.isSafeInteger(number) : Number.isFinite(number), "INVALID_OPTION",
      `--${item.option} must be ${item.kind === "count" ? "a non-negative integer written in digits" : "a non-negative number written in digits (a decimal point allowed)"}, or none for no `
      + `${item.key.startsWith("writingReserve") ? "writing reserve" : "limit"}; not ${JSON.stringify(given)}. Nothing was written, sent or recorded.`);
    values[item.key] = number;
  }
  return values;
}

/**
 * The actions: the API call each sends and the operator input kind it is recorded as. options: the command's options (--stage,
 * --exit, --model, --python, and for the exit adjust_budget the budget values, BUDGET_OPTIONS). Stop, pause, resume, Auto, the stop boundary,
 * a pause exit, archive and restore of a task, regenerating a stage's reading version (F8), and the execution configuration's interpreter
 * (M11a part A: M11b step 0) are the operator's controls of a blind run. A separately captured explicit user-goal addition is operator input,
 * never a model answer, a generated scientific correction, an edit or a redo.
 * needs: the options the action requires; takes: those it may carry besides (review fix batch 1, finding idx 0; with COMMON_OPTIONS, optionsTaken).
 */
export const CONTROL_ACTIONS = Object.freeze({
  stop: { kind: "stop", call: task => ({ method: "POST", path: `/tasks/${task}/stop` }) },
  resume: { kind: "resume", call: task => ({ method: "POST", path: `/tasks/${task}/resume` }) },
  pause: { kind: "pause", call: task => ({ method: "POST", path: `/tasks/${task}/pause` }) },
  "auto-on": { kind: "auto_on", call: task => ({ method: "POST", path: `/tasks/${task}/auto`, body: { enabled: true } }) },
  "auto-off": { kind: "auto_off", call: task => ({ method: "POST", path: `/tasks/${task}/auto`, body: { enabled: false } }) },
  boundary: { kind: "boundary", needs: ["stage"], call: (task, options) => ({ method: "PUT", path: `/tasks/${task}/boundary`, body: { stopAfterStageId: options.stage === "none" ? null : options.stage } }) },
  goal: { kind: "goal_addition", needs: ["text", "goal-capture", "goal-capture-sha256"], call: (task, options) => ({ method: "PATCH", path: `/tasks/${task}/goal`, body: { text: options.text } }) },
  exit: { kind: "exit", needs: ["exit"], takes: ["model", ...BUDGET_OPTIONS.map(item => item.option)], call: (task, options) => ({ method: "POST", path: `/tasks/${task}/exit`,
    body: { exitId: options.exit, ...(options.model ? { modelId: options.model } : {}), ...budgetValues(options) } }) },
  archive: { kind: "archive", call: task => ({ method: "POST", path: `/tasks/${task}/archive` }) },
  restore: { kind: "restore", call: task => ({ method: "POST", path: `/tasks/${task}/restore` }) },
  regenerate: { kind: "regenerate", needs: ["stage"], call: (task, options) => ({ method: "POST", path: `/tasks/${task}/pdf/${options.stage}/regenerate` }) },
  "execution-config": { kind: "config", needs: ["python"], call: (task, options) => ({ method: "PUT", path: `/tasks/${task}/execution-config`, body: { pythonExecutable: options.python } }) },
});

/**
 * The options an action takes (review fix batch 1, finding idx 0): COMMON_OPTIONS, then what it needs and may carry besides, in
 * CONTROL_OPTIONS's order. Which exit takes the budget values and which takes --model is control's own check (only adjust_budget takes the
 * budget values; only MODEL_EXITS take --model, review fix batch 2).
 */
export function optionsTaken(name) {
  const action = Object.hasOwn(CONTROL_ACTIONS, name) ? CONTROL_ACTIONS[name] : null;
  const taken = new Set([...COMMON_OPTIONS, ...(action?.needs ?? []), ...(action?.takes ?? [])]);
  return CONTROL_OPTIONS.filter(option => taken.has(option));
}

/** The exact task layout is recorded by the producer; its prepare record must still name this run. */
async function instanceOf(run) {
  ensure(typeof run.config.tasksRoot === "string" && run.config.tasksRoot, "INSTANCE_UNKNOWN", `The run ${run.dir} names no tasks root, so it has no instance to control.`);
  const { tasksRoot, target } = instanceForTasksRoot(run.config.tasksRoot);
  let prepared;
  try { prepared = await readJson(path.join(target, RECORDS, "blind-prepare-record.json")); }
  catch (error) { throw new BlindError("INSTANCE_UNKNOWN", `${path.join(target, RECORDS, "blind-prepare-record.json")} cannot be read (${error.code ?? error.message}): ${target} is not an instance prepared by prepare-run.mjs.`); }
  ensure(typeof prepared.blindRun === "string" && samePath(prepared.blindRun, run.dir), "INSTANCE_UNKNOWN",
    `The prepare record of ${target} names the blind run ${prepared.blindRun ?? "(none)"}, not ${run.dir}.`);
  ensure(Number.isSafeInteger(prepared.ports?.backend) && typeof prepared.fingerprint?.current === "string", "INSTANCE_UNKNOWN",
    `The prepare record of ${target} names no backend port or release fingerprint.`);
  ensure(samePath(preparedTasksRoot(prepared), tasksRoot), "INSTANCE_UNKNOWN", "The run and its original preparation name different task roots.");
  return { target, tasksRoot, prepared };
}

const errorText = error => `${error?.name ?? "Error"}: ${error?.message ?? error}${error?.cause ? ` (cause: ${error.cause.code ?? error.cause.message ?? error.cause})` : ""}`;

/**
 * The interpreter an execution-config control names lies inside the instance (M11a review fix batch 1, finding idx 17; blind-procedure.md
 * section 14 step 8). The programs of a blind run are not sandboxed (charter 9.3): one can install packages into the environment of the
 * interpreter that runs it (sys.executable -m pip install ...), so a blind run gets an environment of its own made in the instance
 * (<instance>\.venv, by the instance's tools/bootstrap_python_environment.py), never the repository's development .venv or another
 * shared one. Checked on disk with links and junctions resolved (the interpreter and the instance both by their real paths); a path that
 * cannot be resolved or is not a file is INVALID_OPTION, one outside the instance INTERPRETER_OUTSIDE_INSTANCE, before anything is sent or
 * recorded.
 */
async function interpreterInInstance(python, target) {
  let real;
  try { real = await fs.realpath(python); }
  catch (error) { throw new BlindError("INVALID_OPTION", `--python ${python} cannot be resolved on disk (${error.code ?? error.message}). Nothing was sent or recorded.`); }
  ensure((await fs.stat(real)).isFile(), "INVALID_OPTION", `--python ${python} is not a file. Nothing was sent or recorded.`);
  const root = await fs.realpath(target);
  ensure(within(root, real, { allowRoot: false }), "INTERPRETER_OUTSIDE_INSTANCE", `--python ${python}${samePath(real, python) ? "" : ` (on disk ${real})`} is not inside the instance ${root}. `
    + "A program the blind run executes can change the environment of the interpreter that runs it (for example install packages into it), so the run uses an "
    + "environment of its own made in the instance: <instance>\\.venv by the instance's tools/bootstrap_python_environment.py --install (blind-procedure.md section 14 step 8), "
    + "never the repository's .venv. Nothing was sent or recorded.", { python, real, instance: root });
}

/** Whether the backend on origin is the instance (GET /api/health); as prepare-run.mjs declare-limit checks it. */
async function backendIdentity(origin, fetchImpl, prepared, target) {
  let health;
  try {
    const answer = await fetchImpl(`${origin}/api/health`, { method: "GET", redirect: "error", signal: AbortSignal.timeout(10_000) });
    health = JSON.parse(Buffer.from(await answer.arrayBuffer()).toString("utf8"));
  } catch (error) {
    throw new BlindError("BACKEND_UNREACHABLE", `GET ${origin}/api/health gave no answer that can be read (${errorText(error)}): the instance's backend is not running there. Nothing was sent or recorded.`);
  }
  const identity = { status: health?.status ?? null, projectRoot: typeof health?.projectRoot === "string" ? health.projectRoot : null, fingerprint: health?.releaseContract?.fingerprint ?? null };
  const checks = { ready: identity.status === "ready", projectRoot: identity.projectRoot !== null && samePath(identity.projectRoot, target),
    fingerprint: identity.fingerprint === prepared.fingerprint.current };
  ensure(Object.values(checks).every(Boolean), "BACKEND_NOT_TARGET", `The backend on ${origin} is not this run's instance (${Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name).join(", ")} `
    + `differ: it reports ${JSON.stringify(identity)}; the instance is ${target} with the fingerprint ${prepared.fingerprint.current}). Nothing was sent or recorded.`, { identity, checks });
  return identity;
}

/** The engine events of the task (run/events.jsonl) as { count, events: [{ kind, at }] } (kinds and times only). */
async function engineEvents(tasksRoot, task) {
  const text = await fs.readFile(path.join(tasksRoot, task, "run", "events.jsonl"), "utf8").catch(() => "");
  const events = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line);
      events.push({ kind: typeof value?.kind === "string" ? value.kind : null, at: typeof value?.at === "string" ? value.at : null,
        ...(typeof value?.control === "string" ? { control: value.control } : {}), ...(typeof value?.cause === "string" ? { cause: value.cause } : {}) });
    }
    catch { events.push({ kind: "(unreadable line)", at: null }); }
  }
  return events;
}

/** What the recorded answer keeps of a response body: its size and sha256, the run state it names, an error text (never the whole view). */
function answerSummary(bytes) {
  const out = { bytes: bytes.length, sha256: sha256(bytes) };
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); } catch { out.text = bytes.toString("utf8").slice(0, 400); return out; }
  const view = value?.view ?? value;
  // The task view (service/tasks.ts view): engine.machine, engine.openCall, runConfig.auto.
  const machine = view?.engine?.machine ?? view?.machine ?? null;
  if (machine && typeof machine === "object") out.machine = { kind: machine.kind ?? null, reason: machine.reason ?? null, cause: machine.cause ?? null, ...(Array.isArray(machine.exits) ? { exits: machine.exits } : {}) };
  if (view?.engine && "openCall" in view.engine) out.openCall = view.engine.openCall ? { callId: view.engine.openCall.callId ?? null, stageId: view.engine.openCall.stageId ?? null } : null;
  if (typeof view?.runConfig?.auto === "boolean") out.auto = view.runConfig.auto;
  // M12b preparation part A (E2 (a)): the budget values of the task view's run configuration, as the answer gave them (null: not set).
  if (view?.runConfig && typeof view.runConfig === "object")
    out.budget = Object.fromEntries(BUDGET_OPTIONS.filter(item => Object.hasOwn(view.runConfig, item.key)).map(item => [item.key, view.runConfig[item.key] ?? null]));
  if (typeof value?.error === "string") out.error = value.error.slice(0, 600);
  if (value?.rejection) out.rejection = JSON.stringify(value.rejection).slice(0, 600);
  if (value?.queued) out.queued = { stageId: value.queued.stageId ?? null, requested: value.queued.requested ?? null };
  return out;
}

/**
 * The control command (the header). options: run, action, task, note, and per action stage (boundary: a stage id or "none"; regenerate),
 * exit (exit: the exit id, with model only for MODEL_EXITS, review fix batch 2; for adjust_budget one or more of BUDGET_OPTIONS and no model, M12b preparation part A),
 * python (execution-config: an absolute path of an interpreter inside the instance, interpreterInInstance), req (optional: the request the
 * control is for, for example the closed request whose in-flight call it retires; recorded). An option the action does not take
 * (optionsTaken) is INVALID_OPTION, like one control does not know (review fix batch 1). inject (tests): backendOrigin in place of the
 * instance's backend port, fetchImpl, eventWaitMs (CONTROL_EVENT_WAIT_MS), afterIntent (runs after the intent is written, before the call).
 */
export async function control(options, { backendOrigin = null, fetchImpl = globalThis.fetch, eventWaitMs = CONTROL_EVENT_WAIT_MS, afterIntent = null } = {}) {
  ensure(typeof options.run === "string" && options.run, "INVALID_OPTION", "--run is required.");
  const action = CONTROL_ACTIONS[options.action];
  ensure(action, "INVALID_OPTION", `--action must be one of ${Object.keys(CONTROL_ACTIONS).join(", ")}, not ${JSON.stringify(options.action ?? null)}.`);
  ensure(TASK_ID.test(options.task ?? ""), "INVALID_OPTION", "--task lw-<uuid> is required (the task the call acts on).");
  ensure(typeof options.note === "string" && options.note.trim(), "INVALID_OPTION", "--note is required: what is done and why (recorded with the input).");
  for (const need of action.needs ?? []) ensure(typeof options[need] === "string" && options[need], "INVALID_OPTION", `--action ${options.action} needs --${need}.`);
  if (options.stage !== undefined) ensure(options.stage === "none" || STAGE_ID.test(options.stage), "INVALID_OPTION", `--stage must be a stage id${options.action === "boundary" ? " or none" : ""}.`);
  if (options.exit !== undefined) ensure(EXIT_ID.test(options.exit), "INVALID_OPTION", "--exit must be an exit id (for example retry_after_check).");
  if (options.python !== undefined) ensure(path.isAbsolute(options.python), "INVALID_OPTION", "--python must be an absolute path.");
  if (options.req !== undefined) ensure(/^req-\d{4,}$/.test(options.req), "INVALID_OPTION", "--req must name a request of the run (req-NNNN).");
  // M12b preparation part A (E2 (a)): the budget values, only with the exit adjust_budget, which needs one and takes no model; checked here,
  // before the run is loaded, so that a refusal writes, sends and records nothing.
  const unknown = Object.keys(options).filter(key => options[key] !== undefined && !CONTROL_OPTIONS.includes(key));
  ensure(!unknown.length, "INVALID_OPTION", `control does not take ${unknown.map(key => `--${key}`).join(", ")}. Nothing was written, sent or recorded.`);
  const budgetGiven = BUDGET_OPTIONS.filter(item => options[item.option] !== undefined).map(item => `--${item.option}`);
  const adjustBudget = options.action === "exit" && options.exit === "adjust_budget";
  ensure(adjustBudget || !budgetGiven.length, "INVALID_OPTION", `${budgetGiven.join(", ")} ${budgetGiven.length > 1 ? "are" : "is"} taken only with --action exit --exit adjust_budget`
    + `${options.action === "exit" ? ` (not with --exit ${options.exit})` : ` (not with --action ${options.action})`}. Nothing was written, sent or recorded.`);
  // Review fix batch 1 (finding idx 0): an option the action does not take, refused here; before, the call was sent and chained without it.
  const taken = optionsTaken(options.action);
  const unused = Object.keys(options).filter(key => options[key] !== undefined && !taken.includes(key));
  ensure(!unused.length, "INVALID_OPTION", `--action ${options.action} does not take ${unused.map(key => `--${key}`).join(", ")}: the call it sends would not carry `
    + `${unused.length > 1 ? "them" : "it"}. It takes ${taken.map(key => `--${key}`).join(", ")}. Nothing was written, sent or recorded.`);
  if (adjustBudget) {
    ensure(budgetGiven.length > 0, "INVALID_OPTION", `--exit adjust_budget needs at least one of ${BUDGET_OPTIONS.map(item => `--${item.option}`).join(", ")} (a value, or none for no limit). `
      + "Nothing was written, sent or recorded.");
    ensure(options.model === undefined, "INVALID_OPTION", "--model is not taken with --exit adjust_budget (the exit states the budget only). Nothing was written, sent or recorded.");
    budgetValues(options);
  }
  // Review fix batch 2 (finding idx 3): --model only with the exits whose engine reads it (MODEL_EXITS; the action is exit here, the check
  // above refused --model with any other action); before, it went with any exit, was sent and chained, and another exit did not apply it.
  if (options.model !== undefined) ensure(MODEL_EXITS.includes(options.exit), "INVALID_OPTION", `--model is taken only with --exit ${MODEL_EXITS.join(" or --exit ")} `
    + `(the exits whose engine code reads the model); with --exit ${options.exit} the call would carry it and the engine would not apply it. Nothing was written, sent or recorded.`);
  const run = await loadRun(options.run);
  let goalCapture = null;
  if (options.action === "goal") {
    ensure(options.text.trim().length > 0 && Buffer.byteLength(options.text) <= 100_000 && path.isAbsolute(options["goal-capture"])
      && /^[a-f0-9]{64}$/.test(options["goal-capture-sha256"]), "INVALID_OPTION", "An explicit bounded user addition and its exact before-capture are required.");
    goalCapture = { file: options["goal-capture"], sha256: options["goal-capture-sha256"] };
    const { replayCodexGoalCapture } = await import("./codexGoalAppend.mjs");
    await replayCodexGoalCapture({ run, reference: goalCapture, text: options.text, task: options.task, requireLive: true });
  }
  const { target, tasksRoot, prepared } = await instanceOf(run);
  preparedTaskRoot(prepared, options.task); // Existing root/task junction and duplicate-layout checks precede any HTTP action.
  if (options.action === "execution-config") await interpreterInInstance(options.python, target);
  const origin = loopbackOrigin(backendOrigin ?? `http://127.0.0.1:${prepared.ports.backend}`);
  const call = action.call(options.task, options);
  const url = `${origin}/api/v4/lightweight${call.path}`;
  let outcome = null;
  const recorded = await recordOperatorControl(run.dir, { kind: action.kind, note: options.note, perform: async (current, { intend }) => {
    const identity = await backendIdentity(origin, fetchImpl, prepared, target);
    const before = await engineEvents(tasksRoot, options.task);
    // Review fix, batch 9: the complete lines of the task's events before the call (the operator event it causes comes after them).
    const linesBefore = (await taskEventLines(tasksRoot, options.task).catch(() => [])).length;
    const requestedAt = nowIso();
    const described = { action: options.action, task: options.task, ...(options.req ? { req: options.req } : {}), method: call.method, path: `/api/v4/lightweight${call.path}`,
      ...(call.body !== undefined ? { body: call.body } : {}), ...(goalCapture ? { goalCapture } : {}), releaseHeader: prepared.fingerprint.current, backend: { origin, projectRoot: identity.projectRoot } };
    await intend({ ...described, requestedAt, engineEventLinesBefore: linesBefore });
    if (afterIntent) await afterIntent();
    if (goalCapture) {
      const { replayCodexGoalCapture } = await import("./codexGoalAppend.mjs");
      await replayCodexGoalCapture({ run: current, reference: goalCapture, text: options.text, task: options.task, requireLive: true });
    }
    let response = null, bytes = null, error = null;
    try {
      response = await fetchImpl(url, { method: call.method, redirect: "error", signal: AbortSignal.timeout(CONTROL_TIMEOUT_MS),
        headers: { "X-AutoPhysicist-Release": prepared.fingerprint.current, ...(call.body !== undefined ? { "Content-Type": "application/json" } : {}) },
        ...(call.body !== undefined ? { body: JSON.stringify(call.body) } : {}) });
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (caught) { error = errorText(caught); }
    const respondedAt = nowIso();
    outcome = { accepted: error === null && response.status >= 200 && response.status < 300, status: response?.status ?? null, error };
    // The engine's own record of this input (operatorEvents.mjs): the first operator event after linesBefore that the call caused and no
    // chain record accounts for; an accepted call's own event may be written after the answer (202), so it is waited for.
    const caused = { tasksRoot, task: options.task, fromLine: linesBefore, action: options.action, body: call.body ?? null, accepted: error !== null ? null : outcome.accepted,
      accounted: chainAccounts(current.chain) };
    let event = await causedEvent(caused).catch(() => null);
    const expected = expectsEvent(options.action, caused.accepted);
    for (const deadline = Date.now() + eventWaitMs; !event && expected && Date.now() < deadline;) {
      await new Promise(resolve => setTimeout(resolve, 50));
      event = await causedEvent(caused).catch(() => null);
    }
    const after = await engineEvents(tasksRoot, options.task);
    return { control: { ...described, requestedAt, respondedAt, status: outcome.status, accepted: outcome.accepted, ...(error ? { error } : {}), ...(bytes ? { answer: answerSummary(bytes) } : {}),
      engineEvents: after.slice(before.length), engineEventsBefore: before.length, engineEventLinesBefore: linesBefore, operatorEvents: event ? [event] : [],
      ...(!event && expected ? { operatorEventMissing: `The engine wrote no ${options.action} event of this call within ${Math.round(eventWaitMs / 1000)} s of its answer; `
        + "when it writes one later, audit-final lists it as unrecorded: name it then with operator-input --engine-event <lw-id>#<line>." } : {}) } };
  } });
  if (!outcome.accepted) throw new BlindError(outcome.status === null ? "CONTROL_NO_ANSWER" : "CONTROL_REFUSED",
    `${call.method} ${call.path} ${outcome.status === null ? `gave no answer that can be read (${outcome.error}); whether it reached the backend is what the task's events show`
      : `was refused by the instance (status ${outcome.status}${recorded.control.answer?.error ? `: ${recorded.control.answer.error}` : ""})`}. `
    + `The attempt is recorded as operator input (chain record ${recorded.seq}, accepted ${outcome.status === null ? "unknown" : "false"}); look at the task's state before anything else.`,
    { record: recorded.seq, control: recorded.control });
  return recorded;
}
