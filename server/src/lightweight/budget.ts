// Budget and usage of a task (charter 9.2; implementation plan M12a item 2; design M12a part B, decisions D8-D16, D19, D20).
// Pure functions and read-only record readers, shared by the engine (the hard budget before each request, the writing reserve,
// the budget values a request states) and the service (the usage view): both judge with the same functions.
//
// Usage is read from the engine's own records only: the call records (calls/<callId>/meta.json) and the records of the model's
// tool operations (calls/<callId>/ops/NN.json). The records of program runs (tools/python.ts) and the other records the
// application keeps are never read here: whether the run goes on is never decided from them (importRules.test.ts).
//   requests  the calls counted as sent (sent, received, unknown, sent after stop; a record that cannot be read counts), the
//             count calls.ts countSent gives;
//   tokens    the provider's usage, added up only for calls that report both input and output tokens (shown, never a budget);
//   cost      each API call's tokens at the price declared now for its model (model-prices.json; decisions D13, D14: computed
//             when read, so a corrected price corrects the total, "at the prices declared now"); a manual call is counted apart,
//             no API charge being recorded by this application for it (D12), never as a cost of zero;
//   time      active time (D10): each API call from sent to the end the engine saw in this process (CallMeta.endedAt), and each
//             tool operation of the model from running to its result (ToolOpRecord.endedAt). Waits for the user and for a manual
//             answer, pauses and the time the engine was not running are never counted.
// A budget item whose usage or price is not known for some call or operation it counts is not applied (D11): it neither pauses
// the run nor holds back tools, and the request, the pause and the view say why; the known part is shown as such. An estimate
// never enters usage (charter 9.2: the local token estimate only arranges materials). So is a cost budget, or a writing reserve of cost,
// read in another currency than the prices are declared in now (M12a review fix batch 2, costValueCurrency): no amount the user set
// is ever read in a currency it was not given in.
// The writing reserve (D8, D9): for each budget item one total, divided equally among the stages that release it
// (runtimeDefaults.budget.reserveReleaseStages; requests and milliseconds as whole numbers, the remainder going to the later
// stages). The part of a stage is no longer kept once the run's position reaches that stage. It is derived from the position each
// time, so a redo that steps back keeps it again and a linked run starts with the parts of its inherited stages released; nothing
// records a release. A released part is never a limit on its stage: the stage may use whatever is not kept for the stages after it.
import { promises as fs } from "node:fs";
import { callCountsAsSent, callPaths, validateCallMeta } from "./calls.js";
import { CALL_ID_PATTERN } from "./state.js";
import { stageIndex, stageLabel, type StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";
import { readToolOp, toolRoundPaths, type ToolOpRecord } from "./toolRounds.js";
import { readRescueAttempts, rescueCallMatches, rescueHasUnmeasuredRecovery } from "./technicalRescueRecords.js";
import type { CallMeta, ControlFile } from "./types.js";

export const BUDGET_ITEMS = ["requests", "cost", "time"] as const;
export type BudgetItem = typeof BUDGET_ITEMS[number];

// ---------------------------------------------------------------- declared prices (decision D13)

/** Location of the declared model prices under the application data root (app-data/); the service passes the absolute path (M12a part B2). */
export const MODEL_PRICES_RELATIVE_PATH = "lightweight/model-prices.json";

/**
 * model-prices.json:
 * { "schemaVersion": 1, "currency": "USD", "models": { "<model id>": { "inputPerMillionTokens": 0.27, "outputPerMillionTokens": 1.1 } } }
 * The price of a model's input and output tokens per million, in the file's currency, as the user declares it. Cache and reasoning
 * tokens are not priced apart (a limitation, docs/lightweight/file-handoff.md section 33).
 */
export interface DeclaredPrice { inputPerMillionTokens: number; outputPerMillionTokens: number }

export interface ModelPricesReading {
  /** The currency of every declared price; null when the file declares none. */
  currency: string | null;
  /**
   * M12a review fix batch 2 (findings 9 and 12): the first currency the file declared (its firstCurrency, written by the service when a change
   * of the currency replaces it; absent: the currency it declares now). A cost value of the controls given while no currency was declared is
   * read in it (costValueCurrency). Absent (undefined) when the file declares no currency.
   */
  firstCurrency?: string | null;
  /** The error code when the file exists but could not be read (an I/O failure, never "absent"); a cost value is then never saved with a currency guessed. */
  unreadable?: string;
  /** Declared prices by model id; empty when the file is absent, empty or declares none that can be used. */
  prices: ReadonlyMap<string, DeclaredPrice>;
  /** Problems found in the file (it is then read as far as it can be); never a reason to pause. */
  problems: string[];
}

export const NO_DECLARED_PRICES: ModelPricesReading = Object.freeze({ currency: null, prices: new Map<string, DeclaredPrice>(), problems: [] });

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Parses the text of model-prices.json. Empty text and {} declare nothing. A price in another currency than the file's, or one that is
 * not a non-negative number, is not declared and the problem says so (D13: read as undeclared, never a pause).
 */
export function parseModelPrices(text: string): ModelPricesReading {
  const trimmed = text.trim(); // trim also removes a byte order mark (U+FEFF)
  if (!trimmed) return { currency: null, prices: new Map(), problems: [] };
  let value: unknown;
  try { value = JSON.parse(trimmed); }
  catch (error) { return { currency: null, prices: new Map(), problems: [`model-prices.json is not JSON (${describeError(error)}); no price is declared.`] }; }
  if (!isRecord(value)) return { currency: null, prices: new Map(), problems: ["model-prices.json is not a JSON object; no price is declared."] };
  const problems: string[] = [];
  if (value.schemaVersion !== undefined && value.schemaVersion !== 1) problems.push(`model-prices.json schemaVersion ${JSON.stringify(value.schemaVersion)} is not 1; the prices it lists are read as schema 1.`);
  // M12a review fix batch 2: the first currency the file declared, when a change of the currency recorded it; else the currency it declares.
  const named = typeof value.currency === "string" && value.currency.trim() ? value.currency.trim() : null;
  const first = named === null ? {} : { firstCurrency: typeof value.firstCurrency === "string" && value.firstCurrency.trim() ? value.firstCurrency.trim() : named };
  if (value.models === undefined) return { currency: named, ...first, prices: new Map(), problems };
  if (!isRecord(value.models)) return { currency: null, prices: new Map(), problems: [...problems, "model-prices.json models is not an object; no price is declared."] };
  // No model listed: nothing is declared, so no currency is required (the service keeps the declared currency when the last price is removed;
  // a file in which no currency was ever declared has currency null).
  if (!Object.keys(value.models).length) return { currency: named, ...first, prices: new Map(), problems };
  if (named === null)
    return { currency: null, prices: new Map(), problems: [...problems, `model-prices.json names no currency (received ${JSON.stringify(value.currency)}); no price is declared.`] };
  const currency = named;
  const prices = new Map<string, DeclaredPrice>();
  for (const [modelId, entry] of Object.entries(value.models)) {
    if (!isRecord(entry)) { problems.push(`model-prices.json models.${modelId} is not an object; no price is declared for it.`); continue; }
    if (entry.currency !== undefined && (typeof entry.currency !== "string" || entry.currency.trim() !== currency)) {
      problems.push(`model-prices.json models.${modelId} names the currency ${JSON.stringify(entry.currency)}, not the file's ${currency}; no price is declared for it.`);
      continue;
    }
    if (!isAmount(entry.inputPerMillionTokens) || !isAmount(entry.outputPerMillionTokens)) {
      problems.push(`model-prices.json models.${modelId} declares no non-negative inputPerMillionTokens and outputPerMillionTokens (received ${JSON.stringify(entry.inputPerMillionTokens)} and ${JSON.stringify(entry.outputPerMillionTokens)}); no price is declared for it.`);
      continue;
    }
    prices.set(modelId, { inputPerMillionTokens: entry.inputPerMillionTokens, outputPerMillionTokens: entry.outputPerMillionTokens });
  }
  return { currency, ...first, prices, problems };
}

/**
 * Reads model-prices.json. An absent file declares nothing; a file that cannot be read declares nothing and says why, by the error code
 * only (the system's message names the file's absolute path, and a problem goes into the task's notes).
 */
export async function readModelPrices(file: string): Promise<ModelPricesReading> {
  let text: string;
  try { text = await fs.readFile(file, "utf8"); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { currency: null, prices: new Map(), problems: [] };
    const reason = code ?? (error instanceof Error ? error.name : "error");
    return { currency: null, prices: new Map(), problems: [`model-prices.json could not be read (${reason}); no price is declared.`], unreadable: reason };
  }
  return parseModelPrices(text);
}

// ---------------------------------------------------------------- the currency of the cost values (M12a review fix batch 2, findings 9 and 12)

/**
 * The currency a cost value given now is kept with (engine.ts applyBudgetSettings): the one the declared prices name (null: none). A price file
 * that exists and cannot be read (ModelPricesReading.unreadable) is a storage error, by its error code only (no absolute path): the value is
 * never saved with a currency guessed.
 */
export function currencyForSaving(prices: ModelPricesReading): string | null {
  if (prices.unreadable !== undefined)
    throw new StorageIoError("read", "model-prices.json", Object.assign(new Error(`the declared model prices could not be read (${prices.unreadable})`), { code: prices.unreadable }));
  return prices.currency;
}

/** The currency a cost value of the controls is read in, and why it is not applied now. */
export interface CostValueCurrency {
  /** The currency the declared prices named when the value was given (control.json); null: given while none was declared, or no value is set. */
  given: string | null;
  /** The currency it is read in: the one it was given in, or, given while none was declared, the first currency declared; null: none was ever declared. */
  readIn: string | null;
  /**
   * Set, and read in another currency than the one the prices are declared in now: why it is not applied (restate it); null otherwise.
   * M12a review fix batch 10: also set while the price file cannot be read (ModelPricesReading.unreadable), so the currency the prices are
   * declared in is not known; that reason names the read failure and does not ask for a restatement (one would fail as a storage error).
   */
  notApplied: string | null;
  /** Set, applied, and given while no currency was declared: the sentence that says it is read in the first currency declared; null otherwise. */
  note: string | null;
}

/**
 * The currency of a cost value of the controls, the cost budget or the writing reserve of cost (charter 9.2: no amount the user set is ever read
 * in a currency it was not given in; review rulings on findings 9 and 12). A value given while the prices named a currency is applied only
 * while they name the same one; after a change of the declared currency it is set but not applied (decision D11: never deciding, the request,
 * the pause and the view say why) until the user restates it. A value given while no currency was declared (control.json null, also a record
 * written before the currencies were kept) is read in the first currency declared (model-prices.json firstCurrency, else its currency), and
 * the texts say so. what: the value's name in the reasons ("the cost budget", "the writing reserve of cost").
 */
export function costValueCurrency(what: string, value: number | null, given: string | null | undefined,
  prices: Pick<ModelPricesReading, "currency" | "firstCurrency" | "unreadable">): CostValueCurrency {
  const stored = given ?? null;
  const readIn = stored ?? prices.firstCurrency ?? prices.currency;
  if (value === null) return { given: stored, readIn, notApplied: null, note: null };
  const mismatch = costCurrencyMismatch(stored, prices);
  // Review fix batch 10: with the price file unreadable a restatement cannot help (saving a cost value then fails, currencyForSaving).
  if (mismatch) return { given: stored, readIn, notApplied: `${what} was ${mismatch}${prices.unreadable === undefined ? `; restate ${what}` : ""}`, note: null };
  return { given: stored, readIn, notApplied: null, note: stored === null && readIn !== null ? `${what} was ${givenHow(stored, readIn)}` : null };
}

const givenHow = (stored: string | null, readIn: string | null) => (stored !== null ? `given in ${stored}` : `given before any currency was declared, so read in ${readIn}, the first currency declared`);

/**
 * How a cost value given in the currency stored (null: while none was declared) is read in another currency than the prices are declared in
 * now, as a clause ("given in USD, and the prices are now declared in EUR"); null when it is read in the declared one (costValueCurrency).
 * M12a review fix batch 10 (recheck of findings 9 and 12): a price file that exists and cannot be read (unreadable, its error code) declares
 * no currency, but that is not "no currency is declared now": the currency is not known, so the value is not read in any, and the clause
 * names the read failure ("given in USD, and the currency the prices are declared in now is not known: model-prices.json could not be
 * read (EISDIR)").
 */
export function costCurrencyMismatch(given: string | null | undefined, prices: Pick<ModelPricesReading, "currency" | "firstCurrency" | "unreadable">): string | null {
  const stored = given ?? null;
  if (prices.unreadable !== undefined)
    return `${stored !== null ? `given in ${stored}` : "given before any currency was declared"}, and the currency the prices are declared in now is not known: `
      + `model-prices.json could not be read (${prices.unreadable})`;
  const readIn = stored ?? prices.firstCurrency ?? prices.currency;
  if (readIn === prices.currency) return null;
  return `${givenHow(stored, readIn)}, and ${prices.currency === null ? "no currency is declared now" : `the prices are now declared in ${prices.currency}`}`;
}

// ---------------------------------------------------------------- usage from the records (decisions D10-D14)

/** What the records of a task say it has used (every call record of the task, superseded passes included: usage is never reset). */
export interface TaskUsage {
  calls: {
    /** Every call directory with a call id. */
    records: number;
    /** Calls counted as sent, the request count of the hard budget (an unreadable record counts). */
    sent: number;
    /** Calls the engine recorded as never sent (withheld by a pause, a stop or exit adjust_budget, or refused locally). */
    notSent: number;
    /** Readable calls counted as sent, by channel. */
    byChannel: { api: number; manual: number };
    /** Call records that could not be read (counted as sent; their cost and time are not known). */
    unreadable: string[];
  };
  /** Provider usage, added up over the sent calls that report both counts; the others are counted, never taken as zero. */
  tokens: { input: number; output: number; callsWithUsage: number; callsWithoutUsage: number };
  /**
   * amount: the cost of the sent API calls at the prices declared now; null when any of them is not known (reasons). firstCurrency (M12a
   * review fix batch 2): the first currency the declared prices named (ModelPricesReading.firstCurrency); absent: currency. pricesUnreadable
   * (M12a review fix batch 10): the error code when the price file exists and could not be read (ModelPricesReading.unreadable): the
   * currency the prices are declared in is then not known (costCurrencyMismatch); absent otherwise.
   */
  cost: { amount: number | null; knownAmount: number; currency: string | null; firstCurrency?: string | null; pricesUnreadable?: string; apiCalls: number; manualCalls: number; reasons: string[] };
  /**
   * activeMs: active time (D10); null when the end of a counted call or operation was not observed (reasons). unmeasured: how many
   * counted calls, operations and listings of a call's operations the reasons name. manualWaitMs (M12a part B2; shown, never a
   * budget): the time from sending each manual request to the answer imported for it, over the manual calls that received one.
   */
  time: { activeMs: number | null; knownMs: number; reasons: string[]; unmeasured: number; manualWaitMs: number };
}

/** Groups of calls or operations whose usage is not known, each named by a sentence and the ids it concerns. */
class Unknowns {
  private readonly groups = new Map<string, { text: (count: number) => string; ids: string[] }>();
  add(key: string, text: (count: number) => string, id: string): void {
    const group = this.groups.get(key) ?? { text, ids: [] };
    group.ids.push(id);
    this.groups.set(key, group);
  }
  get size(): number { return this.groups.size; }
  /** Every id named, over all groups. */
  get count(): number { return [...this.groups.values()].reduce((sum, group) => sum + group.ids.length, 0); }
  reasons(): string[] {
    return [...this.groups.values()].map(group => `${group.text(group.ids.length)} (${group.ids.slice(0, 3).join(", ")}${group.ids.length > 3 ? `, and ${group.ids.length - 3} more` : ""})`);
  }
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * A cost to 10 decimals (M12a review fix batch 1, finding 2). A cost is a sum of tokens × price / 10^6 in binary floating point, so a
 * total whose decimal value equals a limit was judged just below it (0.7 + 0.1 is 0.7999999999999999: one more request went out,
 * stating "1.1e-16 USD of 0.8 USD remain") or just above it ("5.6e-17 USD over it"). Every cost the budget adds up, judges or states
 * is rounded so, as linkedRun.ts derivedBudget rounds the derived cost budget (part B2 Q31; from review fix batch 11 through budgetMargin);
 * requests and milliseconds are whole numbers.
 */
export const exactCost = (value: number): number => Number(value.toFixed(10));
const exact = (item: BudgetItem, value: number) => (item === "cost" ? exactCost(value) : value);
/**
 * What the limit leaves over the usage (negative: the usage is over it), from the limit and the usage each taken as the amount it stands
 * for first (M12a review fix batch 10, recheck of finding 2): a cost to 10 decimals each, then the difference to 10 decimals; requests and
 * milliseconds are whole numbers. Whether the budget is reached, what remains, whether that is below the reserve and how far over it the
 * usage is all come from this one figure, so "reached" and "nothing remains" agree for any limit: one typed with more than 10 decimals at
 * a half step (0.30000000005 of 0.3 used) was judged reached on the rounded amounts while the rounded difference left 1e-10. M12a review
 * fix batch 11: exported, with any number of amounts taken, for the default budget of a linked run (linkedRun.ts derivedBudget: the
 * origin's limit less its usage and what its linked runs hold), so the default is what the budget leaves as the budget judges it: 0 for
 * an origin whose budget is reached (before: the difference taken first and rounded after, 1e-10 for that half step).
 */
export function budgetMargin(item: BudgetItem, limit: number, ...taken: number[]): number {
  return exact(item, taken.reduce((left, amount) => left - exact(item, amount), exact(item, limit)));
}

/** A call record, or "unreadable" when it cannot be read or is not a record this engine wrote (as CallRecords.readMeta and countSent). */
async function callRecord(store: FileRunStore, callId: string): Promise<CallMeta | "unreadable" | null> {
  let value: unknown;
  try { value = await store.readOptionalJson<unknown>(callPaths(callId).meta); }
  catch (error) { if (error instanceof StorageIoError) return "unreadable"; throw error; }
  if (value === null) return null;
  try { validateCallMeta(value, callId); } catch { return "unreadable"; }
  return value as CallMeta;
}

/** Milliseconds from one recorded time to another; null when either cannot be read or the clock went back. */
function span(from: string | undefined, to: string | undefined): number | null {
  const start = from ? Date.parse(from) : Number.NaN;
  const end = to ? Date.parse(to) : Number.NaN;
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
}

/** The provider's usage of a call when it reports both counts as non-negative numbers; null otherwise (never taken as zero). */
function reportedTokens(meta: CallMeta): { inputTokens: number; outputTokens: number } | null {
  const tokens = meta.receipt?.usage as { inputTokens?: unknown; outputTokens?: unknown } | undefined;
  return tokens && isAmount(tokens.inputTokens) && isAmount(tokens.outputTokens) ? { inputTokens: tokens.inputTokens, outputTokens: tokens.outputTokens } : null;
}

/** When the call was sent (its first sent entry), if it was. */
const sentAtOf = (meta: CallMeta) => meta.history.find(entry => entry.status === "sent")?.at;

/**
 * The cost of one call at the prices declared now (D13, D14; the GET calls rows of the service, M12a part B2): a sent API call that
 * reports both token counts, for a model with a declared price; null otherwise (a manual call has no API charge recorded by this
 * application, D12; a call never sent costs nothing it could be charged for and is not priced either).
 */
export function callCost(meta: CallMeta, prices: ModelPricesReading): number | null {
  if (meta.channel !== "api" || !callCountsAsSent(meta)) return null;
  const tokens = reportedTokens(meta);
  const price = prices.prices.get(meta.model.id);
  return tokens && price ? exactCost((tokens.inputTokens * price.inputPerMillionTokens + tokens.outputTokens * price.outputPerMillionTokens) / 1_000_000) : null;
}

/** From sending a call to the end the engine saw in this process (CallMeta.endedAt); null when either is not recorded or the clock went back. */
export function callElapsedMs(meta: CallMeta): number | null {
  return meta.endedAt ? span(sentAtOf(meta), meta.endedAt) : null;
}

/**
 * Reads the usage of a task from its call and tool-operation records (read-only; a listing of calls/ that fails is a storage error, a
 * record that cannot be read, or a listing of a call's operations that fails, is counted as described in TaskUsage). prices: the
 * declared prices now (D14).
 */
export async function readUsage(store: FileRunStore, prices: ModelPricesReading = NO_DECLARED_PRICES,
  live: { rescueCallId?: string | null; at?: string } = {}): Promise<TaskUsage> {
  const usage: TaskUsage = {
    calls: { records: 0, sent: 0, notSent: 0, byChannel: { api: 0, manual: 0 }, unreadable: [] },
    tokens: { input: 0, output: 0, callsWithUsage: 0, callsWithoutUsage: 0 },
    cost: { amount: null, knownAmount: 0, currency: prices.currency, firstCurrency: prices.firstCurrency ?? prices.currency,
      ...(prices.unreadable !== undefined ? { pricesUnreadable: prices.unreadable } : {}), apiCalls: 0, manualCalls: 0, reasons: [] },
    time: { activeMs: null, knownMs: 0, reasons: [], unmeasured: 0, manualWaitMs: 0 },
  };
  const costUnknown = new Unknowns();
  const timeUnknown = new Unknowns();
  const callRecords = new Map<string, CallMeta | "unreadable" | null>();
  for (const callId of await store.list("calls")) {
    if (!CALL_ID_PATTERN.test(callId)) continue;
    usage.calls.records++;
    const meta = await callRecord(store, callId);
    callRecords.set(callId, meta);
    if (meta === "unreadable") {
      usage.calls.sent++;
      usage.calls.unreadable.push(callId);
      usage.tokens.callsWithoutUsage++;
      costUnknown.add("unreadable", count => `the record of ${plural(count, "call")} could not be read`, callId);
      timeUnknown.add("unreadable", count => `the record of ${plural(count, "call")} could not be read`, callId);
    } else if (meta) countCall(meta, usage, prices, costUnknown, timeUnknown);
    await countOperations(store, callId, usage, timeUnknown);
  }
  await countRescueOverhead(store, callRecords, usage, timeUnknown, live);
  usage.cost.reasons = costUnknown.reasons();
  usage.cost.amount = costUnknown.size ? null : usage.cost.knownAmount;
  usage.time.reasons = timeUnknown.reasons();
  usage.time.unmeasured = timeUnknown.count;
  usage.time.activeMs = timeUnknown.size ? null : usage.time.knownMs;
  return usage;
}

/** API requests, tokens and prices are already counted above. Add only the rescue's local work outside its API span. */
async function countRescueOverhead(store: FileRunStore, calls: ReadonlyMap<string, CallMeta | "unreadable" | null>, usage: TaskUsage,
  unknown: Unknowns, live: { rescueCallId?: string | null; at?: string }): Promise<void> {
  let attempts: Awaited<ReturnType<typeof readRescueAttempts>>;
  try { attempts = await readRescueAttempts(store); }
  catch (error) {
    if (!(error instanceof StorageIoError)) throw error;
    unknown.add("rescue-unreadable", count => `the journal of ${plural(count, "technical rescue")} could not be read`, "run/technical-rescue");
    return;
  }
  for (const attempt of attempts) {
    const id = `${attempt.stageId}/rescue-${attempt.attempt}`;
    if (rescueHasUnmeasuredRecovery(attempt))
      unknown.add("rescue-recovery", count => `the later local recovery interval of ${plural(count, "technical rescue")} was not measured`, id);
    const owned = live.rescueCallId === attempt.callId && (attempt.outcome === "started" || attempt.outcome === "received");
    const end = attempt.endedAt ?? (owned ? live.at : undefined);
    const elapsed = span(attempt.startedAt, end);
    if (elapsed === null) {
      unknown.add("rescue-end", count => `the actual active end of ${plural(count, "technical rescue")} is unknown`, id);
      continue;
    }
    const meta = calls.get(attempt.callId);
    if (!meta && (attempt.outcome === "not_sent" || (!attempt.endedAt && owned))) {
      usage.time.knownMs += elapsed;
      continue;
    }
    if (!meta || meta === "unreadable" || !rescueCallMatches(attempt, meta)) {
      unknown.add("rescue-call", count => `the API binding of ${plural(count, "technical rescue")} could not be read`, id);
      continue;
    }
    if (meta.notSent || meta.status === "prepared") { usage.time.knownMs += elapsed; continue; }
    const apiElapsed = callElapsedMs(meta), sentAt = sentAtOf(meta);
    if (apiElapsed === null || !sentAt || meta.status === "sent" || Date.parse(sentAt) < Date.parse(attempt.startedAt) || Date.parse(meta.endedAt!) > Date.parse(end!)) {
      unknown.add("rescue-api-span", count => `the API span of ${plural(count, "technical rescue")} is incomplete or outside its active interval`, id);
      continue;
    }
    usage.time.knownMs += elapsed - apiElapsed;
  }
}

function countCall(meta: CallMeta, usage: TaskUsage, prices: ModelPricesReading, costUnknown: Unknowns, timeUnknown: Unknowns): void {
  if (meta.notSent) usage.calls.notSent++;
  const sent = callCountsAsSent(meta);
  if (sent) {
    usage.calls.sent++;
    usage.calls.byChannel[meta.channel]++;
    const tokens = reportedTokens(meta);
    if (tokens) {
      usage.tokens.input += tokens.inputTokens;
      usage.tokens.output += tokens.outputTokens;
      usage.tokens.callsWithUsage++;
    } else usage.tokens.callsWithoutUsage++;
    if (meta.channel === "manual") {
      usage.cost.manualCalls++;
      // Shown apart, never a budget (D10): the wait for the user's manual answer.
      const wait = meta.status === "received" ? span(sentAtOf(meta), meta.history.find(entry => entry.status === "received")?.at ?? meta.receipt?.receivedAt) : null;
      if (wait !== null) usage.time.manualWaitMs += wait;
    } else {
      usage.cost.apiCalls++;
      const cost = callCost(meta, prices);
      // M12a review fix batch 1 (finding 1): a call still in flight has no answer yet, so its cost is not known for that reason (as its
      // time is not known because it has not ended); the provider has not failed to report anything. The view judges at any moment
      // (design risk 10), so it meets such calls while a request is in flight; the engine's gate does not, the open call left "sent"
      // being recorded as unknown (engine.ts recoverSteps, stageStep) before a next request is prepared.
      if (meta.status === "sent") costUnknown.add("unanswered", count => `${plural(count, "API call")} ${count === 1 ? "has" : "have"} not been answered yet`, meta.callId);
      else if (!tokens) costUnknown.add("usage", count => `the provider reported no input and output token counts for ${plural(count, "API call")}`, meta.callId);
      else if (cost === null) costUnknown.add(`price:${meta.model.id}`, count => `no price is declared for model ${meta.model.id} (${plural(count, "API call")})`, meta.callId);
      else usage.cost.knownAmount = exactCost(usage.cost.knownAmount + cost);
    }
  }
  // Active time: an API call that left the engine, from sent to the end the engine saw (D10). A manual call's wait is not counted.
  if (meta.channel !== "api" || meta.notSent || meta.status === "prepared") return;
  if (!sentAtOf(meta)) return;
  if (meta.status === "sent") { timeUnknown.add("in-flight", count => `${plural(count, "API call")} ${count === 1 ? "has" : "have"} not ended`, meta.callId); return; }
  if (!meta.endedAt) {
    timeUnknown.add("end", count => `the end of ${plural(count, "API call")} was not seen by the engine (it was found after a restart, or recorded before end times were kept)`, meta.callId);
    return;
  }
  const elapsed = callElapsedMs(meta);
  if (elapsed === null) timeUnknown.add("clock", count => `the recorded times of ${plural(count, "API call")} do not give a duration (the clock went back)`, meta.callId);
  else usage.time.knownMs += elapsed;
}

/**
 * Whether the times of an operation record can be read: its history lists statuses with times and its endedAt, when present, is text.
 * readToolOp checks only the schema version, the status and the result (M12a review fix batch 1, finding 0).
 */
function opTimesReadable(op: ToolOpRecord): boolean {
  const record = op as unknown as Record<string, unknown>;
  return Array.isArray(record.history) && record.history.every(entry => isRecord(entry) && typeof entry.status === "string" && typeof entry.at === "string")
    && (record.endedAt === undefined || typeof record.endedAt === "string");
}

const opUnreadable = (count: number) => `the record of ${plural(count, "tool operation")} could not be read`;

/** The tool operations of the model in a call's tool round: active time from running to the result the engine saw (D10). */
async function countOperations(store: FileRunStore, callId: string, usage: TaskUsage, timeUnknown: Unknowns): Promise<void> {
  const directory = `${toolRoundPaths(callId).dir}/ops`;
  let names: string[];
  // M12a part B2 (review of part B1, finding 1): a listing that fails makes the active time of this call's operations not known, as
  // an operation record that cannot be read does; it is never a reason to pause (with no time budget set it changes nothing at all).
  try { names = await store.list(directory); }
  catch (error) {
    if (!(error instanceof StorageIoError)) throw error;
    timeUnknown.add("op-unlisted", count => `the tool-operation records of ${plural(count, "call")} could not be listed`, directory);
    return;
  }
  for (const name of names) {
    const match = /^(\d{2})\.json$/.exec(name);
    if (!match) continue;
    const opId = `${callId}-op-${match[1]}`;
    let op: ToolOpRecord | null;
    try { op = await readToolOp(store, callId, Number(match[1])); }
    catch (error) {
      if (!(error instanceof StorageIoError)) throw error;
      timeUnknown.add("op-unreadable", opUnreadable, opId);
      continue;
    }
    if (!op || op.status === "prepared") continue;
    // M12a review fix batch 1 (finding 0): a record readToolOp accepts but whose history or end time cannot be read (one this engine did
    // not write so) is counted as a record that cannot be read, as callRecord treats a call record. Before, op.history.find threw a
    // TypeError here: the usage is read before every request, budget or none, so every later request paused as local_exception and
    // no exit got past it.
    if (!opTimesReadable(op)) { timeUnknown.add("op-unreadable", opUnreadable, opId); continue; }
    if (op.status === "running") { timeUnknown.add("op-running", count => `${plural(count, "tool operation")} of the model ${count === 1 ? "is" : "are"} running or ended unseen`, opId); continue; }
    const runningAt = op.history.find(entry => entry.status === "running")?.at;
    if (!op.endedAt || !runningAt) {
      timeUnknown.add("op-end", count => `the end of ${plural(count, "tool operation")} of the model was not seen by the engine (it was found after a restart, or recorded before end times were kept)`, opId);
      continue;
    }
    const elapsed = span(runningAt, op.endedAt);
    if (elapsed === null) timeUnknown.add("op-clock", count => `the recorded times of ${plural(count, "tool operation")} do not give a duration (the clock went back)`, opId);
    else usage.time.knownMs += elapsed;
  }
}

// ---------------------------------------------------------------- the budget judged (decisions D8, D9, D11, D15, D16)

export interface ReserveItem { stageId: StageId; amount: number; released: boolean }

/** One budget item (requests, cost or time) as judged before a model request. */
export interface BudgetItemStatus {
  /** The hard budget the user set (control.json); null: none. */
  limit: number | null;
  /** What the records give as used; null: not known (reason). */
  used: number | null;
  /** The part of the usage that is known (shown as such when used is null). */
  knownUsed: number;
  /** A hard budget is set and its usage is known: the item pauses the run when reached and keeps its writing reserve (D11). */
  applies: boolean;
  /** Why a set item is not applied (its usage or price is not known); null otherwise. */
  reason: string | null;
  /** applies and used >= limit: the next request is not prepared (or a prepared one not sent) until the budget is adjusted. */
  reached: boolean;
  /** The writing reserve of this item: its total (control.json; null: none), the parts of the release stages, and what is still kept. */
  reserve: { total: number | null; held: number; items: ReserveItem[] };
  /** applies, a reserve is set, and what remains (limit - used) is below the part of the reserve still kept: requests offer no tools. */
  belowReserve: boolean;
}

/**
 * The budget as judged before a model request (written into the request's inputs.json, decision D20, and stated by the request):
 * each item, the currency of the declared prices, the manual calls (no API charge recorded by this application), the two values the
 * request's budget block states, and the reason detail of a budget_reserve wrap-up (null when no applied item is below its reserve).
 */
export interface BudgetStatus {
  schemaVersion: 1;
  /** When it was judged (the time the request was prepared, or a prepared call was about to be sent). */
  at: string;
  /** The stage the run is at (null: the flow is complete); the reserve parts of the release stages up to it are released. */
  stageId: StageId | null;
  currency: string | null;
  manualCalls: number;
  requests: BudgetItemStatus;
  cost: BudgetItemStatus;
  time: BudgetItemStatus;
  /**
   * M12a review fix batch 2 (findings 9 and 12): the currency the cost budget and the writing reserve of cost are read in (costValueCurrency).
   * One read in another currency than the prices are declared in now is not applied (cost.reason, or the reserve's text, says why).
   */
  costCurrency: { budget: CostValueCurrency; reserve: CostValueCurrency };
  text: { remainingBudget: string; writingReserve: string };
  reserveDetail: string | null;
}

/** The parts of a reserve total among the release stages: equal parts; whole numbers give the remainder to the later stages (D8). */
export function reserveParts(total: number, count: number, whole: boolean): number[] {
  if (count <= 0) return [];
  if (whole) {
    const base = Math.floor(total / count);
    const rest = total - base * count;
    return Array.from({ length: count }, (_, index) => base + (index >= count - rest ? 1 : 0));
  }
  const part = total / count;
  return Array.from({ length: count }, (_, index) => (index === count - 1 ? total - part * (count - 1) : part));
}

/** The reserve of one item at a stage: each release stage's part, released once the run's position is at or after that stage (D8). */
export function reserveAt(total: number | null, whole: boolean, releaseStages: readonly StageId[], stageId: StageId | null): BudgetItemStatus["reserve"] {
  if (total === null) return { total: null, held: 0, items: [] };
  const parts = reserveParts(total, releaseStages.length, whole);
  const current = stageId === null ? Number.POSITIVE_INFINITY : stageIndex(stageId);
  const items = releaseStages.map((item, index) => ({ stageId: item, amount: parts[index], released: stageIndex(item) <= current }));
  const held = items.filter(item => !item.released).reduce((sum, item) => sum + item.amount, 0);
  // A cost reserve (not whole) is kept to 10 decimals (finding 2 of M12a review fix batch 1): two parts of 0.3 are 0.15, not 0.15000000000000002.
  return { total, held: whole ? held : exactCost(held), items };
}

type BudgetControl = Pick<ControlFile, "requestLimit" | "costLimit" | "timeLimitMs" | "writingReserveRequests" | "writingReserveCost" | "writingReserveTimeMs"
  | "costCurrency" | "writingReserveCostCurrency">;

/**
 * What remains of an item's hard budget (never below 0), or null when no budget is set, its usage is not known or it is not applied
 * for its currency; a cost to 10 decimals (M12a review fix batch 1, finding 2). The request's text and the view's
 * usage.budget.<item>.remaining both give it.
 */
export function remainingOf(item: BudgetItem, state: Pick<BudgetItemStatus, "limit" | "used"> & { applies?: boolean }): number | null {
  // M12a review fix batch 2: nor when the budget is not applied for its currency (a limit and a usage in two currencies give no remainder).
  return state.limit === null || state.used === null || state.applies === false ? null : Math.max(0, budgetMargin(item, state.limit, state.used));
}

/**
 * currency (the cost item; M12a review fix batch 2): why its hard budget, and why its writing reserve, is not applied for its currency
 * (costValueCurrency notApplied); a reserve not applied never holds back tools, whatever the hard budget leaves.
 */
function itemStatus(item: BudgetItem, limit: number | null, used: number | null, knownUsed: number, unknown: string, reserve: BudgetItemStatus["reserve"],
  currency: { budget: string | null; reserve: string | null } = { budget: null, reserve: null }): BudgetItemStatus {
  const applies = limit !== null && used !== null && currency.budget === null;
  // The limit and the usage are compared as the decimal amounts they stand for (finding 2): a cost to 10 decimals. Reached exactly
  // when nothing remains (remainingOf), both from budgetMargin (review fix batch 10).
  const left = applies ? budgetMargin(item, limit!, used!) : null;
  return {
    limit, used, knownUsed, applies, reason: limit === null ? null : currency.budget ?? (used === null ? unknown : null), reached: left !== null && left <= 0, reserve,
    belowReserve: left !== null && reserve.total !== null && currency.reserve === null && left < exact(item, reserve.held),
  };
}

/**
 * Judges the budget from the controls and the usage (pure). Requests are always known; cost and time apply only while their usage is
 * known (D11). The same function gives the engine's decisions and what the request, the pause and the view state (design risk 10).
 */
export function budgetStatus(input: { control: BudgetControl; usage: TaskUsage; stageId: StageId | null; releaseStages: readonly StageId[]; at: string }): BudgetStatus {
  const { control, usage, stageId, releaseStages } = input;
  const requests = itemStatus("requests", control.requestLimit, usage.calls.sent, usage.calls.sent, "", reserveAt(control.writingReserveRequests, true, releaseStages, stageId));
  // M12a review fix batch 2 (findings 9 and 12): the cost values are applied only in the currency they are read in.
  // Review fix batch 10: a price file that could not be read leaves the declared currency not known (not "none declared now").
  const declared = { currency: usage.cost.currency, firstCurrency: usage.cost.firstCurrency,
    ...(usage.cost.pricesUnreadable !== undefined ? { unreadable: usage.cost.pricesUnreadable } : {}) };
  const costCurrency = {
    budget: costValueCurrency("the cost budget", control.costLimit, control.costCurrency, declared),
    reserve: costValueCurrency("the writing reserve of cost", control.writingReserveCost, control.writingReserveCostCurrency, declared),
  };
  const cost = itemStatus("cost", control.costLimit, usage.cost.amount, usage.cost.knownAmount, `the cost is not known: ${usage.cost.reasons.join("; ")}`,
    reserveAt(control.writingReserveCost, false, releaseStages, stageId), { budget: costCurrency.budget.notApplied, reserve: costCurrency.reserve.notApplied });
  const time = itemStatus("time", control.timeLimitMs, usage.time.activeMs, usage.time.knownMs, `the active time is not known: ${usage.time.reasons.join("; ")}`,
    reserveAt(control.writingReserveTimeMs, true, releaseStages, stageId));
  const status: BudgetStatus = { schemaVersion: 1, at: input.at, stageId, currency: usage.cost.currency, manualCalls: usage.cost.manualCalls, requests, cost, time, costCurrency,
    text: { remainingBudget: "", writingReserve: "" }, reserveDetail: null };
  status.text = { remainingBudget: remainingBudgetText(status), writingReserve: writingReserveText(status) };
  status.reserveDetail = reserveDetailText(status);
  return status;
}

/** The items whose hard budget is reached. */
export const reachedItems = (status: BudgetStatus): BudgetItem[] => BUDGET_ITEMS.filter(item => status[item].reached);
/** The items set but not applied, with the reason (D11). */
export const excludedItems = (status: BudgetStatus): { item: BudgetItem; reason: string }[] =>
  BUDGET_ITEMS.flatMap(item => (status[item].reason ? [{ item, reason: status[item].reason! }] : []));

/// ---------------------------------------------------------------- texts (decision D20: the two values of the budget block)

/** An amount of the item, in words: requests as a count, cost in the currency of the declared prices, time in seconds or minutes. */
export function amountText(item: BudgetItem, value: number, currency: string | null = null): string {
  if (item === "requests") return plural(value, "request");
  return figure(item, value, currency);
}

/** A figure of the item after its name: a count of requests, an amount with its currency, a duration. */
function figure(item: BudgetItem, value: number, currency: string | null): string {
  if (item === "requests") return String(value);
  if (item === "time") return value < 60_000 ? `${Number((value / 1000).toFixed(1))} s` : `${Number((value / 60_000).toFixed(1))} min`;
  const shown = value !== 0 && Math.abs(value) < 0.0001 ? value.toPrecision(2) : String(Number(value.toFixed(4)));
  return currency ? `${shown} ${currency}` : shown;
}

const partsText = (parts: readonly ReserveItem[], status: BudgetStatus, item: BudgetItem) =>
  parts.map(part => `${stageLabel(part.stageId)} ${figure(item, part.amount, status.currency)}`).join(", ");
const sum = (item: BudgetItem, parts: readonly ReserveItem[]) => exact(item, parts.reduce((total, part) => total + part.amount, 0));
/** What remains of an applied item (its limit and usage are known). */
const remaining = (item: BudgetItem, state: BudgetItemStatus) => remainingOf(item, state)!;

/** remainingBudget: for each item, what remains of its hard budget, "not set", or why a set budget is not applied (charter 9.2). */
function remainingBudgetText(status: BudgetStatus): string {
  const { requests, cost, time, currency } = status;
  const sent = `${plural(requests.used!, "request")} sent so far in this task, this one not counted`;
  const requestsText = requests.limit === null ? `not set (${sent})` : `${remaining("requests", requests)} of ${requests.limit} remain (${sent})`;
  const manual = status.manualCalls ? `; ${plural(status.manualCalls, "manual call")} with no API charge recorded by this application` : "";
  // M12a review fix batch 2: a cost budget not applied for its currency is shown in the currency it was given in; one given while no
  // currency was declared says that it is read in the first currency declared.
  const { readIn, note } = status.costCurrency.budget;
  const costText = cost.limit === null ? "not set"
    : cost.applies ? `${figure("cost", remaining("cost", cost), currency)} of ${figure("cost", cost.limit, currency)} remain (${figure("cost", cost.used!, currency)} used, at the prices declared now${manual}${note ? `; ${note}` : ""})`
      : `${figure("cost", cost.limit, readIn ?? currency)} set but not applied: ${cost.reason}${note ? `; ${note}` : ""}`;
  const timeText = time.limit === null ? "not set"
    : time.applies ? `${figure("time", remaining("time", time), null)} of ${figure("time", time.limit, null)} remain (${figure("time", time.used!, null)} of active time used as of preparing this request: `
      + "API calls from sending to their end and the model's tool operations, not waits for the user or for a manual answer)"
      : `${figure("time", time.limit, null)} set but not applied: ${time.reason}`;
  return `requests: ${requestsText}; cost: ${costText}; time: ${timeText}`;
}

/** writingReserve: for each item, the part still kept and for which stages, what was released, "not set", or why it is not applied. */
function writingReserveText(status: BudgetStatus): string {
  if (BUDGET_ITEMS.every(item => status[item].reserve.total === null)) return "not set";
  return BUDGET_ITEMS.map(item => {
    const state = status[item];
    const { total, items } = state.reserve;
    if (total === null) return `${item}: not set`;
    // M12a review fix batch 2: the writing reserve of cost is applied only in the currency it is read in (costValueCurrency).
    const own = item === "cost" ? status.costCurrency.reserve : null;
    const note = own?.note ? `, ${own.note}` : "";
    if (own?.notApplied) return `${item}: ${figure(item, total, own.readIn)} set but not applied: ${own.notApplied}`;
    if (!state.applies)
      return `${item}: ${figure(item, total, status.currency)} set but not applied: ${state.limit === null ? `no hard ${item === "requests" ? "request" : item} budget is set` : state.reason}${note}`;
    const kept = items.filter(part => !part.released);
    const released = items.filter(part => part.released);
    const releasedText = released.length ? `${figure(item, sum(item, released), status.currency)} released as their stages began (${partsText(released, status, item)})` : "";
    if (!kept.length) return `${item}: none kept, ${releasedText}${note}`;
    return `${item}: ${figure(item, sum(item, kept), status.currency)} kept (${partsText(kept, status, item)})${releasedText ? `, ${releasedText}` : ""}${note}`;
  }).join("; ");
}

/** The reason detail of a budget_reserve wrap-up: each applied item whose remaining budget is below the reserve still kept (D15). */
function reserveDetailText(status: BudgetStatus): string | null {
  const below = BUDGET_ITEMS.filter(item => status[item].belowReserve);
  if (!below.length) return null;
  return below.map(item => {
    const state = status[item];
    const kept = state.reserve.items.filter(part => !part.released);
    return `${item}: ${figure(item, remaining(item, state), status.currency)} remain, ${figure(item, state.reserve.held, status.currency)} kept for the later writing stages (${partsText(kept, status, item)})`;
  }).join("; ");
}

/** The reason detail of a continuation whose budget_reserve wrap-up was prepared before its figures were recorded (a record before M12a). */
export const unrecordedReserveDetail = (callId: string) => `the figures were not recorded with call ${callId}, which began this answer`;

/**
 * The detail of a hard_budget pause (charter 7.1, 9.2): each item reached with what was used, whether a prepared call was held back,
 * and the items set but not applied. A budget is checked before each request, so the request that reached it may have gone over it.
 */
export function hardBudgetDetail(status: BudgetStatus, preparedCallId: string | null = null): string {
  const reached = reachedItems(status).map(item => {
    const state = status[item];
    // The amount over it, a cost to 10 decimals (finding 2 of M12a review fix batch 1): never "5.6e-17 USD over it" for 0.1 + 0.2 of 0.3.
    const excess = -budgetMargin(item, state.limit!, state.used!);
    const over = excess > 0 ? ` (${figure(item, excess, status.currency)} over it: a budget is checked before each request, so the request that reached it, or a budget lowered below the usage, leaves the usage above it)` : "";
    if (item === "requests") return `requests: ${state.used} sent of ${state.limit}${over}`;
    if (item === "cost") return `cost: ${amountText("cost", state.used!, status.currency)} used of ${amountText("cost", state.limit!, status.currency)} at the prices declared now${over}`;
    return `time: ${amountText("time", state.used!)} of active time used of ${amountText("time", state.limit!)}${over}`;
  });
  // M12a review fix batch 2: a cost budget read in another currency than the prices are declared in is not applied for that reason, not
  // because its usage is not known.
  const byCurrency = ({ item }: { item: BudgetItem }) => item === "cost" && status.costCurrency.budget.notApplied !== null;
  const unknown = excludedItems(status).filter(entry => !byCurrency(entry)).map(({ item, reason }) => `${item} (${reason})`);
  const currency = excludedItems(status).filter(byCurrency).map(({ item, reason }) => `${item} (${reason})`);
  return `The hard budget is reached: ${reached.join("; ")}. ${preparedCallId ? `The prepared call ${preparedCallId} was not sent.` : "No request was prepared."} `
    + "Usage is never reset; adjust the budget to continue (exit adjust_budget)."
    + (unknown.length ? ` Set but not applied because the usage is not known: ${unknown.join("; ")}.` : "")
    + (currency.length ? ` Set but not applied because of its currency: ${currency.join("; ")}.` : "");
}
