// M5 injection matrix, part two (review of M5; implementation plan section 3, standing rule: every new
// persistent write joins the matrix): every other write of the service layer. Each write point fails once
// ("fail": the same process retries) or kills the process there ("crash": that write and every later
// mutation fail, then the service restarts on the same app-data). Each cell checks what the answer says
// (500 with cause storage_io; a partial save names what was saved; a control that holds in this process
// says so) and what is on disk right after the failure, and that a retry (or the restart and a retry)
// completes the work. The write points: task creation (every write of the staging directory), metadata
// (rename, archive, batch archive), author snapshot, execution configuration, run configuration
// (control.json with the budget values of M12a part B2, reviewer model, declared limits; M12a part B2:
// the declared model prices and their history), a file marked unused, a user tool record, the
// deadline extension, Auto off (the safety direction), Auto on with a model, Continue with a model,
// stop and pause; M6 (the standing rule for the writes of the interface data layer): the default authors
// written after a task's author snapshot (a partial save), the default authors of an empty workspace
// (PUT /author-defaults) and a release mismatch the page records (run/events.jsonl, idempotent by
// recordId). The default authors live in the settings store (settings.json through the original
// createSettingsAuthorDefaults, written whole through a temporary file as StorageService writes it), here
// in a temporary file under the same injection hook. The upload registration, the legacy overlay, the PDF
// status records and Auto on are in injectionMatrixM5.test.ts. No network, no model call: fetch is
// injected and HTTP binds 127.0.0.1:0.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { LightweightServiceOptions } from "../../src/lightweight/service/service.js";
import type { StoreMutation } from "../../src/lightweight/store.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import type { AppSettings } from "../../src/types.js";
import { createSettingsAuthorDefaults } from "../../src/v4/workspaceAuthorDefaults.js";
import { armedInjector, type InjectionMode } from "./helpers/armedInjector.js";
import { DEFAULT_AUTHORS, LW, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { deferred } from "./helpers/scriptedProvider.js";
import { readJson, readJsonLines, tempDirectory } from "./helpers/taskFixture.js";

const ENGINE_DEFAULTS = { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50 };
const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
const lightweightRoot = (h: Harness) => path.join(h.appData, "lightweight");
const create = async (h: Harness, body: Record<string, unknown> = { modelId: "route-model" }) => {
  const answer = await h.call("POST", `${LW}/tasks`, body);
  assert.equal(answer.status, 201, JSON.stringify(answer.body));
  return answer.body.task.taskId as string;
};
const view = async (h: Harness, taskId: string) => (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
const optionalJson = async <T>(root: string, relative: string): Promise<T | null> => readJson<T>(root, relative).catch(() => null);
const control = (h: Harness, taskId: string) => readJson<{ auto: boolean; request: string; modelId: string | null; roundCap: number }>(taskRoot(h, taskId), "control.json");
const upload = (text: string) => ({ fileName: "notes.txt", mediaType: "text/plain", contentBase64: Buffer.from(text).toString("base64") });
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
async function until(predicate: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let wait = 0; !await predicate(); wait++) {
    if (wait > 2000) throw new Error(`Timed out waiting for ${what}.`);
    await tick();
  }
}
type StoreHook = (relative: string, mutation: StoreMutation) => void;
/** Service options a cell adds (the default-author store). */
type CellServices = Pick<LightweightServiceOptions, "readDefaultAuthors" | "saveDefaultAuthors">;

/**
 * The settings store of the default authors as server/src/index.ts builds it (createSettingsAuthorDefaults over
 * StorageService's settings.json, written whole through a temporary file), in a temporary file; the hook sees
 * the write as "settings.json".
 */
function settingsAuthorDefaults(file: string, hook?: StoreHook): CellServices {
  const defaults = createSettingsAuthorDefaults({
    loadSettings: async () => JSON.parse(await fs.readFile(file, "utf8")) as AppSettings,
    async saveSettings(settings: AppSettings) {
      hook?.("settings.json", "write");
      await fs.writeFile(`${file}.tmp`, `${JSON.stringify(settings, null, 2)}\n`);
      await fs.rename(`${file}.tmp`, file);
      return settings;
    },
  });
  return { readDefaultAuthors: () => defaults.read(), saveDefaultAuthors: authors => defaults.save(authors) };
}
const savedDefaultAuthors = async (c: Context) => (JSON.parse(await fs.readFile(c.settingsFile!, "utf8")) as AppSettings).defaultAuthors ?? [];
const CHANGED_AUTHORS = [{ ...DEFAULT_AUTHORS[0], name: "Changed Author" }];
const releaseMismatchBody = (recordId: string) => ({ recordId, observedAt: "2026-09-25T10:00:00.000Z", source: "write_guard", pageRelease: "a".repeat(64),
  backendRelease: "b".repeat(64), operation: "POST /api/v4/lightweight/tasks/lw-x/messages" });
const RECORD_ID = "rm-00000000-0000-4000-8000-00000000c0de";
/** M12a part B2: the declared prices and a run configuration with every kind of value (control.json, run-config.json, the limits, the prices). */
const PRICES = { currency: "USD", models: { "route-model": { inputPerMillionTokens: 0.5, outputPerMillionTokens: 2 } } };
const RUN_SETTINGS = ["roundCap", "costLimit", "timeLimitMs", "writingReserveCost", "writingReserveTimeMs"];
const RUN_CONFIG_BODY = { roundCap: 3, costLimit: 5, timeLimitMs: 60_000, writingReserveCost: 1, writingReserveTimeMs: 1_000, reviewerModelId: "route-env-model",
  modelLimits: { "route-model": { inputTokens: 5000 } }, modelPrices: PRICES };
/** M12a review fix batch 2 (finding 11): a model-prices.json that cannot be parsed (review ruling F2), and the copies of it kept aside. */
const UNPARSEABLE_PRICES = "{\"currency\": \"USD\", \"models\": {\"route-model\": \n";
const keptAside = async (h: Harness) => (await fs.readdir(lightweightRoot(h))).filter(name => /^model-prices\.unreadable-.+\.json$/.test(name)).sort();
/** The frontend release-mismatch records of a task (run/events.jsonl) and its technical-condition count. */
async function mismatchRecords(h: Harness, taskId: string): Promise<{ records: Array<{ recordId: string }>; technical: number }> {
  const events = (await h.call("GET", `${LW}/tasks/${taskId}/events`)).body as { events: Array<{ kind: string; cause?: string; scope?: string; recordId: string }>; countsByClass: Record<string, number> };
  return { records: events.events.filter(event => event.kind === "technical_pause" && event.cause === "identity_mismatch" && event.scope === "frontend"),
    technical: events.countsByClass.technical_condition ?? 0 };
}

/** The generic storage answer: the operation did not complete and nothing it wrote is used. */
function assertNothingChanged(answer: { status: number; body: { error: string; cause: string; saved?: unknown } }, file: string): void {
  assert.equal(answer.status, 500, JSON.stringify(answer.body));
  assert.equal(answer.body.cause, "storage_io");
  assert.match(answer.body.error, new RegExp(file.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")));
  assert.match(answer.body.error, /The operation did not complete, and nothing it may have written before the failure is used; try again\.$/);
  assert.equal(answer.body.saved, undefined);
}

interface Context {
  taskId: string;
  /** A second task (batch archive), a registered file, the held call and its release. */
  second?: string;
  fileId?: string;
  callId?: string;
  release?: () => void;
  roundCapBefore?: number;
  /** The settings file of the default authors (cells with services). */
  settingsFile?: string;
}

interface Cell {
  name: string;
  /** The write the cell fails (service writes and engine writes see task-relative paths; model-limits.json is relative to app-data/lightweight). */
  write: (relative: string, mutation: StoreMutation, context: Context) => boolean;
  /** Which matching write fails (default the first). */
  target?: number;
  prepare?: (h: Harness, context: Context) => Promise<void>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers are JSON of many shapes
  act: (h: Harness, context: Context) => Promise<{ status: number; body: any }>;
  /** Right after the failure (a held call is released here before a crash restarts the service). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers are JSON of many shapes
  failed: (h: Harness, context: Context, answer: { status: number; body: any }, mode: InjectionMode) => Promise<void>;
  /** The retry in the same process after "fail", or in the restarted service after "crash". */
  retry: (h: Harness, context: Context, mode: InjectionMode) => Promise<void>;
  /** Service options of the cell, for the first start (with the hook) and the restart (without it). */
  services?: (context: Context, hook?: StoreHook) => CellServices;
}

/** Holds the task's first model call until released (the harness's fetch waits on it and honours an abort). */
async function holdFirstCall(h: Harness, context: Context, start: () => Promise<unknown>): Promise<void> {
  const hold = deferred<void>();
  context.release = () => hold.resolve();
  h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n`, ...(number === 1 ? { wait: hold.promise } : {}) });
  await start();
  await until(() => h.fetch.count === 1, "the held call");
  context.callId = (await view(h, context.taskId)).openCall.callId as string;
}

const CELLS: Cell[] = [
  {
    name: "metadata (rename)", write: relative => relative === "service/metadata.json",
    act: (h, c) => h.call("PATCH", `${LW}/tasks/${c.taskId}`, { title: "Renamed title" }),
    async failed(h, c, answer) {
      assertNothingChanged(answer, "service/metadata.json");
      const metadata = await readJson<{ title: string; revision: number }>(taskRoot(h, c.taskId), "service/metadata.json");
      assert.deepEqual([metadata.title, metadata.revision], ["New research task", 0], "the metadata on disk is the one before the request");
    },
    async retry(h, c) {
      assert.equal((await h.call("PATCH", `${LW}/tasks/${c.taskId}`, { title: "Renamed title" })).status, 200);
      const metadata = await readJson<{ title: string; revision: number }>(taskRoot(h, c.taskId), "service/metadata.json");
      assert.deepEqual([metadata.title, metadata.revision], ["Renamed title", 1]);
    },
  },
  {
    name: "metadata (archive and restore)", write: relative => relative === "service/metadata.json",
    act: (h, c) => h.call("POST", `${LW}/tasks/${c.taskId}/archive`),
    async failed(h, c, answer) {
      assertNothingChanged(answer, "service/metadata.json");
      assert.equal((await readJson<{ archived: boolean }>(taskRoot(h, c.taskId), "service/metadata.json")).archived, false);
      assert.ok(((await h.call("GET", `${LW}/tasks`)).body as { taskId: string }[]).some(task => task.taskId === c.taskId), "still listed as not archived");
    },
    async retry(h, c) {
      assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/archive`)).status, 200);
      assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/restore`)).status, 200);
      const metadata = await readJson<{ archived: boolean; revision: number }>(taskRoot(h, c.taskId), "service/metadata.json");
      assert.deepEqual([metadata.archived, metadata.revision], [false, 2]);
    },
  },
  {
    name: "metadata (batch archive, the second task's write)", write: relative => relative === "service/metadata.json", target: 1,
    async prepare(h, c) { c.second = await create(h); },
    act: (h, c) => h.call("DELETE", `${LW}/tasks`, { taskIds: [c.taskId, c.second] }),
    async failed(h, c, answer) {
      // The first task stays archived and the answer says so; the second is listed with the failure.
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      assert.deepEqual(answer.body.archived.lightweight, [c.taskId]);
      assert.deepEqual(answer.body.notArchived, [c.second]);
      assert.match(answer.body.notArchivedReasons[0].reason, /its metadata could not be written \(.*service\/metadata\.json.*\); it is not archived/);
      assert.equal((await readJson<{ archived: boolean }>(taskRoot(h, c.taskId), "service/metadata.json")).archived, true);
      assert.equal((await readJson<{ archived: boolean }>(taskRoot(h, c.second!), "service/metadata.json")).archived, false);
    },
    async retry(h, c) {
      const again = await h.call("DELETE", `${LW}/tasks`, { taskIds: [c.second] });
      assert.deepEqual([again.status, again.body.archived.lightweight, again.body.notArchived], [200, [c.second], []]);
      for (const id of [c.taskId, c.second!]) assert.equal((await readJson<{ archived: boolean }>(taskRoot(h, id), "service/metadata.json")).archived, true);
    },
  },
  {
    name: "author snapshot", write: relative => relative.startsWith("service/authors/"),
    act: (h, c) => h.call("PUT", `${LW}/tasks/${c.taskId}/authors`, { authors: [{ ...DEFAULT_AUTHORS[0], name: "Changed Author" }] }),
    async failed(h, c, answer) {
      assertNothingChanged(answer, "service/authors/authors-0002.json");
      const authors = (await h.call("GET", `${LW}/tasks/${c.taskId}/authors`)).body;
      assert.deepEqual([authors.versions, authors.snapshot.authors[0].name], [[1], DEFAULT_AUTHORS[0].name]);
    },
    async retry(h, c) {
      const saved = await h.call("PUT", `${LW}/tasks/${c.taskId}/authors`, { authors: [{ ...DEFAULT_AUTHORS[0], name: "Changed Author" }] });
      assert.deepEqual([saved.status, saved.body.snapshot.version], [200, 2], "the next version follows without a gap");
      assert.deepEqual((await h.call("GET", `${LW}/tasks/${c.taskId}/authors`)).body.versions, [1, 2]);
    },
  },
  {
    // M6: Save Authors of a task also sets the default authors for new tasks (FP-AU04), after the snapshot.
    name: "default authors after a task's author snapshot (a partial save)", write: relative => relative === "settings.json",
    services: (c, hook) => settingsAuthorDefaults(c.settingsFile!, hook),
    act: (h, c) => h.call("PUT", `${LW}/tasks/${c.taskId}/authors`, { authors: CHANGED_AUTHORS }),
    async failed(h, c, answer) {
      // The snapshot was saved and the defaults were not: the answer says both, never "nothing changed".
      assert.equal(answer.status, 500, JSON.stringify(answer.body));
      assert.deepEqual([answer.body.cause, answer.body.saved, answer.body.notSaved], ["storage_io", ["the task author snapshot v2"], ["the default authors for new tasks"]]);
      assert.match(answer.body.error, /^Author information was saved for this project, but could not be remembered for new projects\./);
      assert.match(answer.body.error, /[^.]\. Saved before the failure: the task author snapshot v2; not saved: the default authors for new tasks\. Send the values that were not saved again\.$/);
      assert.doesNotMatch(answer.body.error, /nothing (was )?changed/i);
      const authors = (await h.call("GET", `${LW}/tasks/${c.taskId}/authors`)).body;
      assert.deepEqual([authors.versions, authors.snapshot.authors[0].name], [[1, 2], "Changed Author"], "the snapshot is on disk as the answer says");
      assert.deepEqual((await savedDefaultAuthors(c)).map(author => author.name), [DEFAULT_AUTHORS[0].name], "the defaults are the ones before the request");
      assert.deepEqual((await h.call("GET", `${LW}/author-defaults`)).body.authors.map((author: { name: string }) => author.name), [DEFAULT_AUTHORS[0].name]);
    },
    async retry(h, c, mode) {
      if (mode === "fail") {
        // Save Authors again (the page's way): a new snapshot with the same authors, and the defaults are saved.
        const again = await h.call("PUT", `${LW}/tasks/${c.taskId}/authors`, { authors: CHANGED_AUTHORS });
        assert.deepEqual([again.status, again.body.snapshot.version], [200, 3], JSON.stringify(again.body));
        assert.deepEqual((await h.call("GET", `${LW}/tasks/${c.taskId}/authors`)).body.versions, [1, 2, 3]);
        const [second, third] = await Promise.all([2, 3].map(version => readJson<{ authors: unknown }>(taskRoot(h, c.taskId), `service/authors/authors-000${version}.json`)));
        assert.deepEqual(third.authors, second.authors, "the retried snapshot has the same authors");
      } else {
        // After the restart only the part that was not saved is sent: the defaults, without another snapshot.
        const again = await h.call("PUT", `${LW}/author-defaults`, { authors: CHANGED_AUTHORS });
        assert.equal(again.status, 200, JSON.stringify(again.body));
        assert.deepEqual((await h.call("GET", `${LW}/tasks/${c.taskId}/authors`)).body.versions, [1, 2], "no further snapshot");
      }
      assert.deepEqual((await savedDefaultAuthors(c)).map(author => author.name), ["Changed Author"]);
      const next = await create(h);
      assert.equal((await view(h, next)).authors.authors[0].name, "Changed Author", "a new task starts from the saved defaults");
    },
  },
  {
    // M6 (UI-16, FP-AU06): the default authors of an empty workspace; no task is involved.
    name: "default authors (PUT /author-defaults)", write: relative => relative === "settings.json",
    services: (c, hook) => settingsAuthorDefaults(c.settingsFile!, hook),
    act: h => h.call("PUT", `${LW}/author-defaults`, { authors: CHANGED_AUTHORS }),
    async failed(h, c, answer) {
      assert.equal(answer.status, 500, JSON.stringify(answer.body));
      assert.equal(answer.body.cause, "storage_io");
      assert.match(answer.body.error, /^The default authors for new tasks could not be saved: injected (fail|crash) before write of settings\.json\. No task was created or changed; save them again\.$/);
      assert.doesNotMatch(answer.body.error, /this project/, "no project is involved: the settings store's Save Authors wording is not repeated");
      assert.deepEqual((await savedDefaultAuthors(c)).map(author => author.name), [DEFAULT_AUTHORS[0].name]);
      assert.deepEqual((await h.call("GET", `${LW}/tasks/${c.taskId}/authors`)).body.versions, [1], "no task changed");
    },
    async retry(h, c) {
      const again = await h.call("PUT", `${LW}/author-defaults`, { authors: CHANGED_AUTHORS });
      assert.equal(again.status, 200, JSON.stringify(again.body));
      assert.deepEqual(again.body.authors.map((author: { name: string }) => author.name), ["Changed Author"]);
      assert.deepEqual((await savedDefaultAuthors(c)).map(author => author.name), ["Changed Author"]);
      assert.deepEqual((await h.call("GET", `${LW}/tasks/${c.taskId}/authors`)).body.versions, [1], "the existing task keeps its snapshot (FP-AU08)");
    },
  },
  {
    // M6 (plan M6 item 3): a release mismatch the page saw, recorded in run/events.jsonl; idempotent by recordId.
    name: "release mismatch record", write: relative => relative === "run/events.jsonl",
    act: (h, c) => h.call("POST", `${LW}/tasks/${c.taskId}/release-mismatch`, releaseMismatchBody(RECORD_ID)),
    async failed(h, c, answer) {
      // The page keeps the record on a 5xx answer and sends it again (client.ts flushReleaseMismatches).
      assertNothingChanged(answer, "run/events.jsonl");
      assert.deepEqual(await mismatchRecords(h, c.taskId), { records: [], technical: 0 }, "nothing was recorded or counted");
    },
    async retry(h, c) {
      const sent = await h.call("POST", `${LW}/tasks/${c.taskId}/release-mismatch`, releaseMismatchBody(RECORD_ID));
      assert.deepEqual([sent.status, sent.body.recorded, sent.body.counts.technical_condition], [201, true, 1], JSON.stringify(sent.body));
      const again = await h.call("POST", `${LW}/tasks/${c.taskId}/release-mismatch`, releaseMismatchBody(RECORD_ID));
      assert.deepEqual([again.status, again.body.recorded, again.body.counts.technical_condition], [200, false, 1], "the same record sent again is not counted again");
      const { records, technical } = await mismatchRecords(h, c.taskId);
      assert.deepEqual([records.map(record => record.recordId), technical], [[RECORD_ID], 1]);
      assert.equal((await h.call("GET", `${LW}/tasks/${c.taskId}/events`)).body.unreadableLines, 0);
    },
  },
  {
    name: "execution configuration", write: relative => relative === "service/execution-config.json",
    act: (h, c) => h.call("PUT", `${LW}/tasks/${c.taskId}/execution-config`, { workingDirectory: "working/runs" }),
    async failed(h, c, answer) {
      assertNothingChanged(answer, "service/execution-config.json");
      const config = (await h.call("GET", `${LW}/tasks/${c.taskId}/execution-config`)).body;
      assert.deepEqual([config.configured, config.workingDirectory], [false, "working"]);
    },
    async retry(h, c) {
      const saved = await h.call("PUT", `${LW}/tasks/${c.taskId}/execution-config`, { workingDirectory: "working/runs" });
      assert.deepEqual([saved.status, saved.body.configured, saved.body.workingDirectory], [200, true, "working/runs"]);
    },
  },
  // M12a part B2 (design section 4, risk 2; acceptance A7): the run configuration carries the cost and time budgets and their writing
  // reserves (in the one control.json write) and the declared model prices, whose file and history are two more write points, each
  // failed and crashed. The prices' history is best effort, as the declared limits' history: a failed line leaves the change saved
  // and answered as saved (the task's activity records it in the same process).
  ...(["control.json", "service/run-config.json", "model-limits.json", "model-prices.json", "model-prices-history.jsonl"] as const).map((file): Cell => ({
    name: `run configuration (${file})`, write: relative => relative === file,
    async prepare(h, c) { c.roundCapBefore = (await control(h, c.taskId)).roundCap; assert.notEqual(c.roundCapBefore, 3); },
    act: (h, c) => h.call("PUT", `${LW}/tasks/${c.taskId}/run-config`, RUN_CONFIG_BODY),
    async failed(h, c, answer) {
      const root = taskRoot(h, c.taskId);
      const saved: string[] = { "control.json": [], "service/run-config.json": RUN_SETTINGS, "model-limits.json": [...RUN_SETTINGS, "reviewerModelId"],
        "model-prices.json": [...RUN_SETTINGS, "reviewerModelId", "modelLimits"], "model-prices-history.jsonl": Object.keys(RUN_CONFIG_BODY) }[file];
      if (!saved.length) assertNothingChanged(answer, file);
      else if (file === "model-prices-history.jsonl") assert.equal(answer.status, 200, JSON.stringify(answer.body));
      else {
        // A later file failed: the answer names what was saved and what was not, never "nothing changed".
        assert.equal(answer.status, 500, JSON.stringify(answer.body));
        assert.deepEqual([answer.body.cause, answer.body.saved, answer.body.notSaved], ["storage_io", saved, Object.keys(RUN_CONFIG_BODY).filter(key => !saved.includes(key))]);
        assert.match(answer.body.error, new RegExp(`Saved before the failure: ${saved.join(", ")}; not saved: `));
        assert.doesNotMatch(answer.body.error, /nothing/i);
      }
      const now = await readJson<Record<string, unknown>>(root, "control.json");
      // M12a review fix batch 2 (findings 9 and 12): the currency of each cost value is written in the same change (the one this request declares).
      assert.deepEqual([now.roundCap, now.costLimit, now.timeLimitMs, now.writingReserveCost, now.writingReserveTimeMs, now.costCurrency, now.writingReserveCostCurrency],
        saved.includes("roundCap") ? [3, 5, 60_000, 1, 1_000, "USD", "USD"] : [c.roundCapBefore, null, null, null, null, null, null], "the control values are all old or all new");
      assert.equal((await optionalJson<{ reviewerModelId: string }>(root, "service/run-config.json"))?.reviewerModelId ?? null, saved.includes("reviewerModelId") ? "route-env-model" : null);
      assert.equal(await optionalJson(lightweightRoot(h), "model-limits.json") !== null, saved.includes("modelLimits"), "the declared limit is saved only when the answer says so");
      assert.equal((await readJsonLines(lightweightRoot(h), "model-limits-history.jsonl").catch(() => [])).length, saved.includes("modelLimits") ? 1 : 0);
      assert.deepEqual(await optionalJson(lightweightRoot(h), "model-prices.json"), saved.includes("modelPrices") ? { schemaVersion: 1, ...PRICES } : null,
        "the declared prices are saved only when the answer says so");
      assert.equal((await readJsonLines(lightweightRoot(h), "model-prices-history.jsonl").catch(() => [])).length, 0, "no price change was recorded");
    },
    async retry(h, c) {
      const saved = await h.call("PUT", `${LW}/tasks/${c.taskId}/run-config`, RUN_CONFIG_BODY);
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      assert.deepEqual([saved.body.runConfig.roundCap, saved.body.runConfig.reviewerModelId, saved.body.runConfig.costLimit, saved.body.runConfig.writingReserveTimeMs], [3, "route-env-model", 5, 1_000]);
      assert.deepEqual((await readJson<{ models: unknown }>(lightweightRoot(h), "model-limits.json")).models, { "route-model": { inputTokens: 5000 } });
      // The retry sends the whole request again: a limit change saved before the failure is recorded again with it (two requests).
      assert.equal((await readJsonLines(lightweightRoot(h), "model-limits-history.jsonl")).length, file.startsWith("model-prices") ? 2 : 1, "each request's change is recorded once");
      assert.deepEqual(await readJson(lightweightRoot(h), "model-prices.json"), { schemaVersion: 1, ...PRICES });
      assert.equal((await readJsonLines(lightweightRoot(h), "model-prices-history.jsonl")).length, 1, "the price change is recorded once");
      assert.equal(saved.body.usage.cost.currency, "USD", "the view reads the declared prices");
      assert.deepEqual([saved.body.runConfig.costCurrency, saved.body.runConfig.writingReserveCostCurrency, saved.body.usage.budget.cost.applies], ["USD", "USD", true]);
    },
  })),
  // M12a review fix batch 2 (finding 11; review rulings F2, G3): over a model-prices.json that cannot be parsed, the change keeps its bytes
  // aside (model-prices.unreadable-<time>.json) and then writes the declaration anew: two more write points of the run configuration, each
  // failed and crashed. The original bytes are never lost: a copy that a failed request made stays beside the file (the history names the
  // copy of the request that saved the change; every copy holds the same bytes).
  ...(["kept aside", "rewritten"] as const).map((point): Cell => ({
    name: `run configuration over an unparseable model-prices.json (${point === "kept aside" ? "its bytes kept aside" : "the declaration written after them"})`,
    write: relative => (point === "kept aside" ? /^model-prices\.unreadable-.+\.json$/.test(relative) : relative === "model-prices.json"),
    async prepare(h, c) {
      c.roundCapBefore = (await control(h, c.taskId)).roundCap;
      await fs.writeFile(path.join(lightweightRoot(h), "model-prices.json"), UNPARSEABLE_PRICES);
    },
    act: (h, c) => h.call("PUT", `${LW}/tasks/${c.taskId}/run-config`, RUN_CONFIG_BODY),
    async failed(h, c, answer) {
      const saved = [...RUN_SETTINGS, "reviewerModelId", "modelLimits"];
      assert.equal(answer.status, 500, JSON.stringify(answer.body));
      assert.deepEqual([answer.body.cause, answer.body.saved, answer.body.notSaved], ["storage_io", saved, ["modelPrices"]]);
      assert.doesNotMatch(answer.body.error, /nothing/i);
      const now = await readJson<Record<string, unknown>>(taskRoot(h, c.taskId), "control.json");
      assert.deepEqual([now.roundCap, now.costLimit, now.costCurrency], [3, 5, "USD"], "the control values were saved (the answer says so)");
      assert.equal(await fs.readFile(path.join(lightweightRoot(h), "model-prices.json"), "utf8"), UNPARSEABLE_PRICES, "the original bytes are where they were");
      const copies = await keptAside(h);
      assert.equal(copies.length, point === "kept aside" ? 0 : 1, copies.join(", "));
      for (const copy of copies) assert.equal(await fs.readFile(path.join(lightweightRoot(h), copy), "utf8"), UNPARSEABLE_PRICES);
      assert.equal((await readJsonLines(lightweightRoot(h), "model-prices-history.jsonl").catch(() => [])).length, 0, "no price change was recorded");
    },
    async retry(h, c) {
      // A time apart from the failed request's, so that a copy it made is never replaced by name here (the same bytes either way).
      h.service.tasks.now = () => "2030-01-01T00:00:00.000Z";
      const retried = await h.call("PUT", `${LW}/tasks/${c.taskId}/run-config`, RUN_CONFIG_BODY);
      assert.equal(retried.status, 200, JSON.stringify(retried.body));
      assert.deepEqual(await readJson(lightweightRoot(h), "model-prices.json"), { schemaVersion: 1, ...PRICES }, "the declaration is written anew, once");
      const history = await readJsonLines<{ unparseable?: { reason: string; keptAs: string } }>(lightweightRoot(h), "model-prices-history.jsonl");
      assert.equal(history.length, 1, "the price change is recorded once");
      const copies = await keptAside(h);
      assert.equal(copies.length, point === "kept aside" ? 1 : 2, copies.join(", "));
      assert.ok(copies.includes(history[0].unparseable!.keptAs), `the history names a copy: ${history[0].unparseable?.keptAs}`);
      assert.match(history[0].unparseable!.reason, /^it is not JSON/);
      for (const copy of copies) assert.equal(await fs.readFile(path.join(lightweightRoot(h), copy), "utf8"), UNPARSEABLE_PRICES, `${copy}: the original bytes`);
    },
  })),
  {
    name: "file marked unused", write: (relative, mutation) => relative === "run/files.jsonl" && mutation === "append",
    async prepare(h, c) { c.fileId = (await h.call("POST", `${LW}/tasks/${c.taskId}/files`, upload("kept bytes\n"))).body.file.fileId as string; },
    act: (h, c) => h.call("DELETE", `${LW}/tasks/${c.taskId}/files/${c.fileId}`),
    async failed(h, c, answer) {
      assertNothingChanged(answer, "run/files.jsonl");
      assert.deepEqual((await readFileRegistry(new FileRunStore(taskRoot(h, c.taskId)))).map(file => file.status), ["in_use"]);
    },
    async retry(h, c) {
      const marked = await h.call("DELETE", `${LW}/tasks/${c.taskId}/files/${c.fileId}`);
      assert.deepEqual([marked.status, marked.body.file.status], [200, "unused"]);
      const [file] = await readFileRegistry(new FileRunStore(taskRoot(h, c.taskId)));
      assert.equal(await fs.readFile(path.join(taskRoot(h, c.taskId), file.path), "utf8"), "kept bytes\n", "the bytes stay");
    },
  },
  {
    name: "user tool record", write: relative => relative === "service/user-tools.jsonl",
    act: (h, c) => h.call("POST", `${LW}/tasks/${c.taskId}/tools`, { tool: "search", params: { query: "synthetic" } }),
    async failed(h, c, answer) {
      assertNothingChanged(answer, "service/user-tools.jsonl");
      assert.deepEqual((await view(h, c.taskId)).userTools, []);
    },
    async retry(h, c) {
      assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/tools`, { tool: "search", params: { query: "synthetic" } })).status, 201);
      assert.equal((await readJsonLines(taskRoot(h, c.taskId), "service/user-tools.jsonl")).length, 1);
    },
  },
  {
    name: "deadline extension", write: (relative, _mutation, c) => relative === `service/timers/${c.callId}.json`,
    prepare: (h, c) => holdFirstCall(h, c, () => h.call("POST", `${LW}/tasks/${c.taskId}/advance`, {})),
    act: (h, c) => h.call("POST", `${LW}/tasks/${c.taskId}/extend`, { callId: c.callId, additionalSeconds: 1800 }),
    async failed(h, c, answer, mode) {
      assertNothingChanged(answer, `service/timers/${c.callId}.json`);
      const timer = await readJson<{ extensions: unknown[]; deadlineAt: string; startedAt: string; timeoutMs: number }>(taskRoot(h, c.taskId), `service/timers/${c.callId}.json`);
      assert.deepEqual(timer.extensions, []);
      assert.equal(Date.parse(timer.deadlineAt) - Date.parse(timer.startedAt), timer.timeoutMs, "the deadline is unchanged");
      assert.deepEqual((await view(h, c.taskId)).openCall.timer.extensions, [], "and so is the running timer");
      if (mode === "crash") c.release!();
    },
    async retry(h, c, mode) {
      if (mode === "crash") {
        // The call was in flight when the process died: after the restart it is not running and cannot be extended.
        assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/extend`, { callId: c.callId, additionalSeconds: 1800 })).status, 409);
        assert.equal(h.fetch.count, 0, "nothing is sent again");
        return;
      }
      const extended = await h.call("POST", `${LW}/tasks/${c.taskId}/extend`, { callId: c.callId, additionalSeconds: 1800 });
      assert.deepEqual([extended.status, extended.body.timer.extensions.length], [200, 1]);
      c.release!();
      await h.service.idle(c.taskId);
      assert.deepEqual((await view(h, c.taskId)).engine.position.delivered, ["reference_intake"]);
    },
  },
  {
    name: "Auto off (the safety direction)", write: relative => relative === "control.json",
    async prepare(h, c) {
      assert.equal((await h.call("PUT", `${LW}/tasks/${c.taskId}/boundary`, { stopAfterStageId: "source_resolution_digest" })).status, 200);
      await holdFirstCall(h, c, () => h.call("POST", `${LW}/tasks/${c.taskId}/auto`, { enabled: true }));
    },
    act: (h, c) => h.call("POST", `${LW}/tasks/${c.taskId}/auto`, { enabled: false }),
    async failed(h, c, answer, mode) {
      assert.equal(answer.status, 500, JSON.stringify(answer.body));
      assert.deepEqual([answer.body.cause, answer.body.autoInThisProcess], ["storage_io", false]);
      assert.match(answer.body.error, /^Auto off could not be saved: .*control\.json.*Auto is off in this process \(no further Auto step is scheduled or run\), control\.json still says Auto is on/);
      assert.equal((await control(h, c.taskId)).auto, true, "control.json still says Auto is on");
      const shown = await view(h, c.taskId);
      assert.deepEqual([shown.runConfig.auto, shown.runConfig.autoInThisProcess], [true, false], "the view shows both");
      c.release!();
      await h.service.idle(c.taskId);
      if (mode === "crash") return;
      // The stage in flight is delivered; no further Auto step runs in this process.
      const after = await view(h, c.taskId);
      assert.deepEqual([after.engine.position.delivered, after.engine.machine], [["reference_intake"], { kind: "waiting_user", reason: "between_stages" }]);
      assert.equal(h.fetch.count, 1, "no request after the one in flight");
    },
    async retry(h, c, mode) {
      if (mode === "crash") {
        // The restart turned Auto off; the call whose answer came after the crash is an unknown outcome, never resent.
        const restarted = await view(h, c.taskId);
        assert.deepEqual([restarted.runConfig.auto, restarted.runConfig.autoInThisProcess], [false, false]);
        assert.equal(h.fetch.count, 0);
        return;
      }
      const off = await h.call("POST", `${LW}/tasks/${c.taskId}/auto`, { enabled: false });
      assert.equal(off.status, 200, JSON.stringify(off.body));
      assert.equal((await control(h, c.taskId)).auto, false);
      // Auto on again releases the hold: the next stage runs.
      assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/auto`, { enabled: true })).status, 200);
      await h.service.idle(c.taskId);
      assert.equal(h.fetch.count, 2);
      assert.deepEqual((await view(h, c.taskId)).engine.machine, { kind: "waiting_user", reason: "stop_boundary" });
    },
  },
  {
    name: "Auto on with a model", write: relative => relative === "control.json",
    async prepare(h, c) { assert.equal((await h.call("PUT", `${LW}/tasks/${c.taskId}/boundary`, { stopAfterStageId: "reference_intake" })).status, 200); },
    act: (h, c) => h.call("POST", `${LW}/tasks/${c.taskId}/auto`, { enabled: true, modelId: "route-env-model" }),
    async failed(h, c, answer) {
      assertNothingChanged(answer, "control.json");
      await h.service.idle(c.taskId);
      const saved = await control(h, c.taskId);
      assert.deepEqual([saved.auto, saved.modelId], [false, "route-model"], "neither Auto nor the model changed");
      assert.equal(h.fetch.count, 0, "nothing was scheduled or sent");
    },
    async retry(h, c) {
      assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/auto`, { enabled: true, modelId: "route-env-model" })).status, 200);
      await h.service.idle(c.taskId);
      assert.deepEqual(h.fetch.bodies.map(body => new URL(body.url).host), ["provider2.invalid"], "the stage ran with the model sent");
    },
  },
  {
    name: "Continue with a model", write: relative => relative === "control.json",
    act: (h, c) => h.call("POST", `${LW}/tasks/${c.taskId}/advance`, { modelId: "route-env-model" }),
    async failed(h, c, answer, mode) {
      // The selection is written under the task lock before the stage step: its failure is the engine's
      // storage_io pause, shown in the answer (after a crash nothing more is written, so only the disk counts).
      if (mode === "fail") {
        assert.equal(answer.status, 200, JSON.stringify(answer.body));
        assert.equal(answer.body.started, false);
        assert.equal(answer.body.view.pause.cause, "storage_io");
        assert.match(answer.body.view.pause.detail, /control\.json/);
        assert.equal((await view(h, c.taskId)).pause.cause, "storage_io", "the pause is recorded");
      }
      assert.equal((await control(h, c.taskId)).modelId, "route-model", "the model was not changed");
      assert.equal(h.fetch.count, 0);
    },
    async retry(h, c, mode) {
      if (mode === "fail") {
        // The pause's retry runs the stage with the model that is saved; the selection is sent again to apply it.
        assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/exit`, { exitId: "retry" })).status, 202);
        await h.service.idle(c.taskId);
        assert.deepEqual(h.fetch.bodies.map(body => new URL(body.url).host), ["provider.invalid"]);
        return;
      }
      assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/advance`, { modelId: "route-env-model" })).status, 202);
      await h.service.idle(c.taskId);
      assert.deepEqual(h.fetch.bodies.map(body => new URL(body.url).host), ["provider2.invalid"]);
    },
  },
  {
    name: "stop", write: relative => relative === "control.json",
    prepare: (h, c) => holdFirstCall(h, c, async () => {
      assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/auto`, { enabled: true })).status, 200);
    }),
    act: (h, c) => h.call("POST", `${LW}/tasks/${c.taskId}/stop`),
    async failed(h, c, answer, mode) {
      assert.equal(answer.status, 500, JSON.stringify(answer.body));
      assert.deepEqual([answer.body.cause, answer.body.appliedInThisProcess, answer.body.autoInThisProcess], ["storage_io", true, false]);
      assert.match(answer.body.error, /^Stop took effect in this process but could not be saved: .*control\.json.*The run waits for the user, a call in flight was stopped and Auto is off in this process/);
      await h.service.idle(c.taskId);
      assert.equal(h.fetch.count, 1, "the call in flight was stopped and nothing else was sent");
      if (mode === "crash") return;
      const shown = await view(h, c.taskId);
      assert.deepEqual(shown.engine.machine, { kind: "waiting_user", reason: "user_stopped" });
      assert.deepEqual([shown.runConfig.auto, shown.runConfig.autoInThisProcess], [true, false]);
      const saved = await control(h, c.taskId);
      assert.deepEqual([saved.request, saved.auto], ["none", true], "control.json was not written");
    },
    async retry(h, c) {
      assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/stop`)).status, 200);
      const saved = await control(h, c.taskId);
      assert.deepEqual([saved.request, saved.auto], ["stop", false]);
      await h.service.idle(c.taskId);
      assert.equal(h.fetch.bodies.length <= 1, true, "nothing is sent after the stop");
    },
  },
  {
    name: "pause", write: relative => relative === "control.json",
    act: (h, c) => h.call("POST", `${LW}/tasks/${c.taskId}/pause`),
    async failed(h, c, answer, mode) {
      assert.equal(answer.status, 500, JSON.stringify(answer.body));
      assert.deepEqual([answer.body.cause, answer.body.appliedInThisProcess, answer.body.autoInThisProcess], ["storage_io", true, undefined]);
      assert.match(answer.body.error, /^Pause took effect in this process but could not be saved: .*control\.json.*control\.json still says the run is not paused; send Pause again to save it\.$/);
      assert.equal((await control(h, c.taskId)).request, "none");
      if (mode === "crash") return;
      assert.deepEqual((await view(h, c.taskId)).engine.machine, { kind: "waiting_user", reason: "user_paused" });
      // The pause holds in this process: a Continue sends nothing.
      await h.call("POST", `${LW}/tasks/${c.taskId}/advance`, {});
      await h.service.idle(c.taskId);
      assert.equal(h.fetch.count, 0);
    },
    async retry(h, c) {
      assert.equal((await h.call("POST", `${LW}/tasks/${c.taskId}/pause`)).status, 200);
      assert.equal((await control(h, c.taskId)).request, "pause");
    },
  },
];

async function injectedHarness(t: TestContext, inject: ReturnType<typeof armedInjector>, services: Partial<CellServices> = {}): Promise<Harness> {
  return startHarness(t, { store: { beforeWrite: inject.hook }, engine: { ...ENGINE_DEFAULTS, store: { beforeWrite: inject.hook } }, ...services });
}

for (const cell of CELLS) {
  for (const mode of ["fail", "crash"] as const) {
    test(`service write, ${cell.name}: ${mode} at the write; the answer says what holds, the disk is as the answer says, and ${mode === "fail" ? "a retry" : "a restart and a retry"} completes`, async t => {
      const context = { taskId: "" } as Context;
      const inject = armedInjector((relative, mutation) => cell.write(relative, mutation, context));
      t.after(() => context.release?.());
      if (cell.services) {
        context.settingsFile = path.join(await tempDirectory(t), "settings.json");
        await fs.writeFile(context.settingsFile, `${JSON.stringify({ workspacePath: "", defaultAuthors: DEFAULT_AUTHORS }, null, 2)}\n`);
      }
      let h = await injectedHarness(t, inject, cell.services?.(context, inject.hook));
      context.taskId = await create(h);
      await cell.prepare?.(h, context);
      inject.arm(cell.target ?? 0, mode);
      const answer = await cell.act(h, context);
      assert.ok(inject.state.fired, `the injected write was reached (matching writes: ${inject.state.writes.join(", ") || "none"})`);
      await cell.failed(h, context, answer, mode);
      if (mode === "crash") {
        // The process is gone: its background work ends with every write failing, then the service starts again.
        await h.close();
        inject.disarm();
        await h.service.forgetRuntime();
        h = await startHarness(t, { appData: h.appData, ...cell.services?.(context) });
      } else inject.disarm();
      await cell.retry(h, context, mode);
    });
  }
}

test("service write, release mismatch record: the process ends after the record is written and before the page sees the answer; after the restart the page's second send is counted once", async t => {
  let h = await startHarness(t);
  const taskId = await create(h);
  const first = await h.call("POST", `${LW}/tasks/${taskId}/release-mismatch`, releaseMismatchBody(RECORD_ID));
  assert.deepEqual([first.status, first.body.recorded], [201, true]);
  // The answer is lost with the process: the page still holds the record and sends it again after the restart.
  await h.close();
  await h.service.forgetRuntime();
  h = await startHarness(t, { appData: h.appData });
  const again = await h.call("POST", `${LW}/tasks/${taskId}/release-mismatch`, releaseMismatchBody(RECORD_ID));
  assert.deepEqual([again.status, again.body.recorded, again.body.counts.technical_condition], [200, false, 1]);
  const { records, technical } = await mismatchRecords(h, taskId);
  assert.deepEqual([records.map(record => record.recordId), technical], [[RECORD_ID], 1]);
  assert.equal((await readJsonLines<{ recordId?: string }>(taskRoot(h, taskId), "run/events.jsonl")).filter(line => line.recordId === RECORD_ID).length, 1, "one line on disk");
});

test("service write, task creation: a failed or crashed write of any file of a new task leaves no task and no staging directory; the retry creates the whole task", async t => {
  const body = { title: "Injected creation", modelId: "route-model", source: { reference: "arXiv:0000.00000", files: [upload("source notes\n")] } };
  const probe = armedInjector();
  const recording = await injectedHarness(t, probe);
  probe.arm(Number.MAX_SAFE_INTEGER, "fail");
  const reference = await create(recording, body);
  // File ids are new for every task: labels and listings are compared with them masked.
  const generic = (name: string) => name.replace(/file-[0-9a-f-]{36}/g, "file-*").split(path.sep).join("/");
  const listing = async (root: string) => (await fs.readdir(root, { recursive: true })).map(name => generic(String(name))).sort();
  const writes = probe.state.writes.map(generic);
  probe.disarm();
  assert.ok(writes.length >= 8, writes.join(", "));
  for (const expected of ["write:task.json", "write:control.json", "write:uploads/file-*/notes.txt", "write:run/files.jsonl", "write:service/authors/authors-0001.json", "write:service/metadata.json", "write:run/state.json"])
    assert.ok(writes.includes(expected), `creation writes ${expected}: ${writes.join(", ")}`);
  const referenceFiles = await listing(taskRoot(recording, reference));
  for (const mode of ["fail", "crash"] as const) {
    for (const [index, label] of writes.entries()) {
      await t.test(`${mode} before ${label}`, async sub => {
        const inject = armedInjector();
        let h = await injectedHarness(sub, inject);
        const tasks = path.join(h.appData, "lightweight", "tasks");
        inject.arm(index, mode);
        const failed = await h.call("POST", `${LW}/tasks`, body);
        assert.equal(generic(inject.state.writes[index] ?? "(no such write)"), label, "the injected write is the one the cell names");
        assert.equal(failed.status, 500, JSON.stringify(failed.body));
        assert.equal(failed.body.cause, "storage_io");
        assert.deepEqual(await fs.readdir(tasks), [], "no task and no staging directory is left");
        if (mode === "crash") { await h.close(); inject.disarm(); h = await startHarness(sub, { appData: h.appData }); } else inject.disarm();
        const created = await create(h, body);
        assert.deepEqual(await fs.readdir(tasks), [created]);
        assert.deepEqual(await listing(path.join(tasks, created)), referenceFiles, "the retry creates every file of the task");
      });
    }
  }
});
