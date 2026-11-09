// M10b step 0 deployment commands of prepare-run.mjs (blind-procedure.md section "M10b 部署（带入任务）"):
//   - declare-limit (M9 decision F3): refused until verify-instance has passed for the blind run; then the input limit of
//     the blind model is declared through the task's run configuration on the real lightweight routes (the service behind
//     an in-process express app on 127.0.0.1, port 0), read back from model-limits.json, its history and GET model-limits,
//     and recorded in <blind run>/deployment/;
//   - probe-inspire (M9 F8 / M10a L16): the INSPIRE address and fields are those of the deployed build, and so is the request:
//     each query goes through the deployed build's own acquisition client (review fix batch 4), with injected INSPIRE answers
//     as its test transport (no network): records without authors or without a preprint date are accepted, only counts, sizes,
//     key sets, author counts and the receipt are recorded, a redirect is followed and a compressed answer refused as the
//     application does;
//   - cleanup-dry-run (review fix batch 4): the dry run's blind run is removed only when it is the run prepare made and holds
//     nothing else; a parent directory holding earlier evidence, a walk that fails, a link, another run or instance in it, or
//     --evidence inside it refuses before anything is copied, unlinked or removed;
//   - review fix batch 5: declare-limit checks that the backend on the port is this instance before it sends anything and records a
//     PUT that throws; probe-inspire records a body that is not JSON without quoting it; abandon-prepare removes a target that
//     prepare exported and did not complete (junctions first), and refuses anything else;
//   - M11a review fix batch 9 (finding idx 21): each PUT declare-limit sends is chained in the blind run as an operator input (kind
//     config) in the same step, with its intent as evidence, refused and failed ones too; a refusal before sending chains nothing (the
//     blind run is now a real run made by initRun: before, a bare directory, and the input a separate operator-input nothing checked).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { INSPIRE_SEARCH_FIELDS, inspireSearchUrl } from "../../src/lightweight/tools/sources.js";
import { BACKEND_RELEASE_CONTRACT } from "../../src/services/releaseContract.js";
import { BLIND_MODEL, blindUrl, constructedTaskInput, loadBlind } from "./helpers/blindHarness.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
interface PrepareModule {
  declareLimit(options: Record<string, unknown>, inject?: { backendOrigin?: string; fetchImpl?: typeof fetch }): Promise<any>;
  probeInspire(options: Record<string, unknown>, inject?: { fetchImpl?: typeof fetch }): Promise<any>;
  cleanupDryRun(options: { target: string; evidence?: string }, inject?: { repository?: string }): Promise<any>;
  abandonPrepare(options: { target: string; evidence?: string }, inject?: { repository?: string }): Promise<any>;
  checkBlindLocations(options: { target: string; blindRun: string; packetsRoot?: string | null; dryRun: boolean }): Promise<void>;
  INSPIRE_PROBE_QUERIES: { topical: string; collaboration: string };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
const prepare = await import(blindUrl("prepare-run.mjs")) as PrepareModule;
const { run: harness } = await loadBlind();
const RECORDS = ".lightweight-instance";
const BLIND_ENTRY = { id: BLIND_MODEL, label: BLIND_MODEL, provider: "openai-compatible" as const, model: BLIND_MODEL, baseUrl: "http://127.0.0.1:9/v1", apiKeyEnv: "AP_BLIND_RELAY_API_KEY" };

async function preparedTarget(t: TestContext, fingerprint: string) {
  const root = await tempDirectory(t);
  const target = path.join(root, "instance");
  const blindRun = path.join(root, "blind-run");
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  await fs.mkdir(path.join(target, "app-data"), { recursive: true });
  // The blind run as prepare makes it (review fix batch 9: declare-limit chains its input there).
  await harness.initRun(blindRun, { relayRuntime: path.join(target, "app-data", "live-api", "blind-relay"), relayOrigin: null, relayModel: BLIND_MODEL,
    tasksRoot: path.join(target, "app-data", "lightweight", "tasks"), transcriptRoots: [path.join(root, "claude")], rotation: 5 });
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ target, blindRun, ports: { frontend: 5177, backend: 8791, relay: 9806 }, fingerprint: { current: fingerprint } }));
  return { root, target, blindRun };
}
/** The operator inputs chained in the blind run: [kind, control action, status, accepted, the intent named as evidence]. */
const chainedInputs = async (blindRun: string) => (await harness.loadRun(blindRun)).chain.filter((record: { kind: string }) => record.kind === "operator_input")
  .map((record: { inputKind: string; control?: { action?: string; status?: number | null; accepted?: boolean | null; intent?: string }; evidence?: Record<string, string> }) => [record.inputKind, record.control?.action ?? null, record.control?.status ?? null, record.control?.accepted ?? null,
    typeof record.control?.intent === "string" && Object.hasOwn(record.evidence ?? {}, record.control.intent)]);
const verification = (blindRun: string, stamp: string, passed: boolean) => fs.mkdir(path.join(blindRun, "deployment"), { recursive: true })
  .then(() => fs.writeFile(path.join(blindRun, "deployment", `verify-instance-${stamp}.json`), JSON.stringify({ schemaVersion: "lightweight-blind-verification-v1", kind: "instance", passed })));
const deployment = async (blindRun: string, stem: string) => (await fs.readdir(path.join(blindRun, "deployment")).catch(() => [] as string[])).filter(name => name.startsWith(`${stem}-`));

/**
 * A fetch that answers GET /api/health the way server/src/services/serverStartup.ts does, for the backend identity given (the
 * in-process app of the tests serves the lightweight routes only), and sends every other request on (to the app on port 0).
 */
function withHealth(identity: { projectRoot: string; fingerprint: string; status?: string }, send: typeof fetch = globalThis.fetch): typeof fetch {
  return (async (url: string | URL, init?: RequestInit) => (new URL(String(url)).pathname === "/api/health"
    ? new Response(JSON.stringify({ ok: (identity.status ?? "ready") === "ready", service: "autophysicist", role: "backend", projectRoot: identity.projectRoot, pid: process.pid,
      status: identity.status ?? "ready", releaseContract: { fingerprint: identity.fingerprint } }), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } })
    : send(url, init))) as typeof fetch;
}

test("M10b declare-limit: refused until verify-instance passed for the blind run (nothing sent); then PUT run-config declares the blind model's input limit, read back from model-limits.json, its history and GET model-limits, and recorded; a stale release is refused before anything is sent, and a write the backend refuses is recorded as not passed", { timeout: 120_000 }, async t => {
  const { target, blindRun } = await preparedTarget(t, BACKEND_RELEASE_CONTRACT.fingerprint);
  const server = await startHarness(t, { appData: path.join(target, "app-data"), models: [BLIND_ENTRY] });
  const created = await server.service.create(constructedTaskInput("Declared limit"));
  assert.ok(created.ok, JSON.stringify(created));
  const task = (created.value as { task: { taskId: string } }).task.taskId;
  // The backend on the port is this instance (its health: ready, the target, the build's fingerprint; review fix batch 5).
  const thisInstance = withHealth({ projectRoot: target, fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint });
  const declare = (options: Record<string, unknown> = {}, fetchImpl: typeof fetch = thisInstance) =>
    prepare.declareLimit({ target, task, "input-tokens": "800000", ...options }, { backendOrigin: server.base, fetchImpl });
  const puts = () => server.requests.filter(line => line.startsWith("PUT ")).length;

  await assert.rejects(declare(), { code: "INSTANCE_UNVERIFIED" });
  await verification(blindRun, "2026-09-28T10-00-00-000Z", true);
  await verification(blindRun, "2026-09-28T11-00-00-000Z", false);
  await assert.rejects(declare(), (error: { code?: string; message: string }) => error.code === "INSTANCE_UNVERIFIED" && /not passed/.test(error.message), "the latest record decides");
  assert.equal(puts(), 0, "nothing was sent");
  for (const tokens of ["0", "-5", "8e5", "abc", "800000.5"]) await assert.rejects(declare({ "input-tokens": tokens }), { code: "INVALID_OPTION" });
  await assert.rejects(declare({ task: "lw-00000000-0000-4000-8000-000000000000" }), { code: "INSTANCE_UNVERIFIED" });
  await verification(blindRun, "2026-09-28T12-00-00-000Z", true);
  await assert.rejects(declare({ task: "lw-00000000-0000-4000-8000-000000000000" }), { code: "TASK_NOT_FOUND" });
  await assert.rejects(declare({ note: " " }), { code: "INVALID_OPTION" });
  assert.equal(puts(), 0);
  assert.deepEqual(await chainedInputs(blindRun), [], "a refusal before sending chains nothing");

  const result = await declare();
  assert.equal(result.passed, true, JSON.stringify(result.checks));
  assert.deepEqual(result.checks, { instanceVerified: true, backendIsTarget: true, answered200: true, limitsFile: true, historyAppended: true, backendServes: true });
  assert.deepEqual(result.backend.identity, { status: "ready", projectRoot: target, fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint });
  assert.deepEqual(result.request.body, { modelLimits: { [BLIND_MODEL]: { inputTokens: 800000 } } });
  assert.equal(result.request.url, `${server.base}${LW}/tasks/${task}/run-config`);
  const limits = JSON.parse(await fs.readFile(path.join(target, "app-data", "lightweight", "model-limits.json"), "utf8"));
  assert.deepEqual(limits, { schemaVersion: 1, models: { [BLIND_MODEL]: { inputTokens: 800000 } } });
  const history = (await fs.readFile(path.join(target, "app-data", "lightweight", "model-limits-history.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual([history.length, history[0].taskId, history[0].changes], [1, task, { [BLIND_MODEL]: { inputTokens: 800000 } }]);
  const [record] = await deployment(blindRun, "declare-limit");
  const written = JSON.parse(await fs.readFile(path.join(blindRun, "deployment", record), "utf8"));
  assert.deepEqual([written.schemaVersion, written.passed, written.inputTokens, written.modelId], ["lightweight-blind-declare-limit-v1", true, 800000, BLIND_MODEL]);
  assert.equal(result.record, path.join(blindRun, "deployment", record));
  // Review fix batch 9: the PUT is chained as an operator input in the same step, its intent as evidence; the record names it.
  assert.deepEqual(await chainedInputs(blindRun), [["config", "declare-limit", 200, true, true]]);
  const [input] = (await harness.loadRun(blindRun)).operatorInputs;
  assert.deepEqual([written.operatorInput.seq, written.operatorInput.kind, input.control.method, input.control.path, input.control.body, /800000 tokens/.test(input.note)],
    [input.seq, "config", "PUT", `${LW}/tasks/${task}/run-config`, { modelLimits: { [BLIND_MODEL]: { inputTokens: 800000 } } }, true]);

  // A backend of another release: its health shows the other fingerprint, so nothing is sent (review fix batch 5; before, the PUT
  // went out and the backend refused it with 409).
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ target, blindRun, ports: { frontend: 5177, backend: 8791, relay: 9806 }, fingerprint: { current: "0".repeat(64) } }));
  const putsBefore = puts();
  await assert.rejects(declare({ "input-tokens": "700000" }), (error: { code?: string; message: string }) => error.code === "BACKEND_NOT_TARGET" && /fingerprint/.test(error.message) && /Nothing was sent/.test(error.message));
  assert.equal(puts(), putsBefore, "nothing was sent");
  assert.equal((await deployment(blindRun, "declare-limit")).length, 1, "a refusal before sending is not recorded");
  assert.equal((await chainedInputs(blindRun)).length, 1, "nor chained");
  // A backend whose health still shows the prepared release but that refuses the write (another build swapped in after the check):
  // the refusal (409) is recorded, not passed, nothing changed.
  const stale = await declare({ "input-tokens": "700000" }, withHealth({ projectRoot: target, fingerprint: "0".repeat(64) }));
  assert.deepEqual([stale.passed, stale.checks.answered200, stale.response.status, stale.response.rejection?.code], [false, false, 409, "frontend_backend_release_mismatch"]);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(target, "app-data", "lightweight", "model-limits.json"), "utf8")), limits, "nothing changed");
  assert.equal((await deployment(blindRun, "declare-limit")).length, 2);
  assert.deepEqual(await chainedInputs(blindRun), [["config", "declare-limit", 200, true, true], ["config", "declare-limit", 409, false, true]], "the refused PUT is chained too");
});

test("M10b declare-limit (review 5): the backend on the port must be this instance before anything is sent — another instance of the same content (same fingerprint, its own project root and app-data, the same task) is refused (BACKEND_NOT_TARGET) and not written (before: its limits, history and task activity took the write, and only this instance's files read back told), as are a backend that is starting, of another release or not answering (BACKEND_UNREACHABLE); a PUT that throws is recorded as not passed with its error, also when the write landed (before: no record, only stderr)", { timeout: 120_000 }, async t => {
  const { target, blindRun, root } = await preparedTarget(t, BACKEND_RELEASE_CONTRACT.fingerprint);
  const server = await startHarness(t, { appData: path.join(target, "app-data"), models: [BLIND_ENTRY] });
  const created = await server.service.create(constructedTaskInput("Declared limit"));
  assert.ok(created.ok, JSON.stringify(created));
  const task = (created.value as { task: { taskId: string } }).task.taskId;
  await server.service.idle(task);
  await verification(blindRun, "2026-09-28T12-00-00-000Z", true);
  // The other instance: the same task (carried, as a dry run of the same tree would hold it) in its own app-data, served by a
  // backend of the same build (same fingerprint), on its own port here (the same port in the failure scenario).
  const otherRoot = path.join(root, "other-instance");
  const otherTask = path.join(otherRoot, "app-data", "lightweight", "tasks", task);
  await fs.cp(path.join(target, "app-data", "lightweight", "tasks", task), otherTask, { recursive: true });
  const other = await startHarness(t, { appData: path.join(otherRoot, "app-data"), models: [BLIND_ENTRY] });
  const otherLimits = path.join(otherRoot, "app-data", "lightweight", "model-limits.json");
  const otherActivity = path.join(otherTask, "run", "activity.jsonl");
  const activityBefore = await fs.readFile(otherActivity).catch(() => null);
  const refused = async (code: string, reason: RegExp, fetchImpl: typeof fetch, origin = other.base) => {
    await assert.rejects(prepare.declareLimit({ target, task, "input-tokens": "800000" }, { backendOrigin: origin, fetchImpl }),
      (error: { code?: string; message: string }) => error.code === code && reason.test(error.message) && /Nothing was sent/.test(error.message), `${code} ${reason}`);
    assert.deepEqual([...server.requests, ...other.requests].filter(line => line.startsWith("PUT ")), [], "nothing was sent");
    assert.equal(await fs.stat(otherLimits).then(() => true, () => false), false, "the other instance's limits were not written");
    assert.deepEqual(await fs.readFile(otherActivity).catch(() => null), activityBefore, "the other instance's task activity is unchanged");
    assert.deepEqual(await deployment(blindRun, "declare-limit"), [], "a refusal before sending is not recorded");
    assert.deepEqual(await chainedInputs(blindRun), [], "nor chained");
  };
  await refused("BACKEND_NOT_TARGET", /projectRoot/, withHealth({ projectRoot: otherRoot, fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint }));
  await refused("BACKEND_NOT_TARGET", /ready/, withHealth({ projectRoot: target, fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint, status: "starting" }), server.base);
  await refused("BACKEND_NOT_TARGET", /fingerprint/, withHealth({ projectRoot: target, fingerprint: "1".repeat(64) }), server.base);
  const down = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8791"), { code: "ECONNREFUSED" }) });
  await refused("BACKEND_UNREACHABLE", /ECONNREFUSED/, (async () => { throw down; }) as typeof fetch, server.base);

  // The PUT throws before it reaches the backend (it went away after the health check): recorded, not passed, with its cause.
  const thisInstance = (send: typeof fetch) => withHealth({ projectRoot: target, fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint }, send);
  const lost = await prepare.declareLimit({ target, task, "input-tokens": "800000" }, { backendOrigin: server.base, fetchImpl: thisInstance((async (url: string | URL, init?: RequestInit) => {
    if (init?.method === "PUT") throw down;
    return globalThis.fetch(url, init);
  }) as typeof fetch) });
  assert.deepEqual([lost.passed, lost.checks.answered200, lost.checks.limitsFile, lost.checks.historyAppended, lost.response.status], [false, false, false, false, null]);
  assert.match(lost.response.error, /TypeError: fetch failed \(cause ECONNREFUSED: connect ECONNREFUSED/);
  // The PUT reaches the backend and the answer is lost (a timeout after the write): recorded, not passed, and the files read back
  // show the write; the command run again passes, and the history holds a line per write.
  const timedOut = await prepare.declareLimit({ target, task, "input-tokens": "800000" }, { backendOrigin: server.base, fetchImpl: thisInstance((async (url: string | URL, init?: RequestInit) => {
    const answer = await globalThis.fetch(url, init);
    if (init?.method !== "PUT") return answer;
    await answer.arrayBuffer();
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  }) as typeof fetch) });
  assert.deepEqual([timedOut.passed, timedOut.checks.answered200, timedOut.checks.limitsFile, timedOut.checks.historyAppended, timedOut.checks.backendServes], [false, false, true, true, true]);
  assert.match(timedOut.response.error, /^TimeoutError/);
  const again = await prepare.declareLimit({ target, task, "input-tokens": "800000" }, { backendOrigin: server.base, fetchImpl: thisInstance(globalThis.fetch) });
  assert.equal(again.passed, true, JSON.stringify(again.checks));
  assert.equal(again.after.historyLines, 2);
  assert.equal((await deployment(blindRun, "declare-limit")).length, 3, "each attempt that sent a request is recorded");
  // Review fix batch 9: and chained, the PUT that threw and the one whose answer was lost with their outcome unknown to the backend.
  assert.deepEqual(await chainedInputs(blindRun), [["config", "declare-limit", null, false, true], ["config", "declare-limit", null, false, true], ["config", "declare-limit", 200, true, true]]);
});

/** The application's acquisition client (server/src/v4/acquisitionHttp.ts, frozen): what a deployed build's dist/v4/acquisitionHttp.js is built from. */
const ACQUISITION_SOURCE = new URL("../../src/v4/acquisitionHttp.ts", import.meta.url).href;

/**
 * A deployed build as prepare-run.mjs finds it: the INSPIRE search address of the application, and its acquisition client (the
 * application's own class, re-exported; with maxResponseBytes, a build whose client has that smaller per-download limit).
 */
async function deployedBuild(target: string, options: { fields?: string; maxResponseBytes?: number } = {}) {
  const fields = options.fields ?? INSPIRE_SEARCH_FIELDS;
  await fs.mkdir(path.join(target, "server", "dist", "lightweight", "tools"), { recursive: true });
  await fs.mkdir(path.join(target, "server", "dist", "v4"), { recursive: true });
  await fs.writeFile(path.join(target, "server", "dist", "lightweight", "tools", "sources.js"), [
    `export const INSPIRE_SEARCH_FIELDS = ${JSON.stringify(fields)};`,
    "export function inspireSearchUrl(query, maxResults) {",
    "  return `https://inspirehep.net/api/literature?${new URLSearchParams({ q: query, page: \"1\", size: String(maxResults), fields: INSPIRE_SEARCH_FIELDS })}`;",
    "}", ""].join("\n"));
  const limit = options.maxResponseBytes;
  await fs.writeFile(path.join(target, "server", "dist", "v4", "acquisitionHttp.js"), limit === undefined
    ? `export { ACQUISITION_LIMITS, BoundedAcquisitionClient } from ${JSON.stringify(ACQUISITION_SOURCE)};\n`
    : [`import { ACQUISITION_LIMITS as BASE, BoundedAcquisitionClient as Base } from ${JSON.stringify(ACQUISITION_SOURCE)};`,
      `export const ACQUISITION_LIMITS = Object.freeze({ ...BASE, maxResponseBytes: ${limit} });`,
      `export class BoundedAcquisitionClient extends Base { constructor(limits = {}, dependencies = {}) { super({ maxResponseBytes: ${limit}, ...limits }, dependencies); } }`, ""].join("\n"));
}

const NAMES = ["Ada Fixture-Author", "Bo Placeholder", "Collaboration Member 7"];
const TITLE = "A synthetic title that must not be recorded";
const ABSTRACT = "A synthetic abstract that must not be recorded";
function inspireRecord(options: { authors?: number | null; date?: string | null } = {}) {
  const metadata: Record<string, unknown> = { control_number: 1234567, titles: [{ title: TITLE }], abstracts: [{ value: ABSTRACT }], arxiv_eprints: [{ value: "2512.01836" }],
    dois: [{ value: "10.0000/fixture" }], publication_info: [{ journal_title: "Fixture J." }] };
  if (options.authors !== null) metadata.authors = Array.from({ length: options.authors ?? 2 }, (_, index) => ({ full_name: NAMES[index % NAMES.length] }));
  if (options.date !== null) metadata.preprint_date = options.date ?? "2025-12-01";
  return { id: "1234567", metadata };
}
const inspireAnswer = (hits: unknown[], status = 200) => new Response(JSON.stringify({ hits: { total: 2400, hits } }), { status, headers: { "Content-Type": "application/json" } });

test("M10b probe-inspire: the deployed build's address, fields and per-download limit; both queries pass with authors on a hit and preprint dates of the three shapes, records without authors or preprint date accepted; only counts, sizes and key sets are recorded; failures are recorded as not passed", { timeout: 60_000 }, async t => {
  const { target, blindRun } = await preparedTarget(t, "f".repeat(64));
  await assert.rejects(prepare.probeInspire({ target }, { fetchImpl: (async () => inspireAnswer([])) as typeof fetch }), { code: "DEPLOYED_BUILD" }, "a target without the deployed build");
  await deployedBuild(target);
  const seen: string[] = [];
  const inits: RequestInit[] = [];
  const topical = [inspireRecord(), inspireRecord({ authors: null }), inspireRecord({ date: null }), inspireRecord({ date: "2025" }), inspireRecord({ date: "2025-12" })];
  const collaboration = [inspireRecord({ authors: 2877, date: "2024-03-01" }), inspireRecord({ authors: 3 })];
  const answers = new Map([[prepare.INSPIRE_PROBE_QUERIES.topical, () => inspireAnswer(topical)], [prepare.INSPIRE_PROBE_QUERIES.collaboration, () => inspireAnswer(collaboration)]]);
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    seen.push(String(url));
    inits.push(init ?? {});
    return answers.get(new URL(String(url)).searchParams.get("q")!)!();
  }) as typeof fetch;
  const result = await prepare.probeInspire({ target }, { fetchImpl });
  assert.equal(result.passed, true, JSON.stringify(result.queries.map((query: { checks: unknown }) => query.checks)));
  assert.deepEqual(seen, [inspireSearchUrl(prepare.INSPIRE_PROBE_QUERIES.topical, 5), inspireSearchUrl(prepare.INSPIRE_PROBE_QUERIES.collaboration, 5)], "the application's own address");
  // The request is the deployed client's (review fix batch 4): its test transport gets the client's own request (GET, redirects
  // left to the client, no header of the probe's own); before, the probe's own fetch asked for JSON and refused every redirect.
  assert.deepEqual(inits.map(init => [init.method, init.redirect, init.headers === undefined]), [["GET", "manual", true], ["GET", "manual", true]]);
  assert.deepEqual([result.transport, result.deployed.fields, result.deployed.maxResponseBytes, result.deployed.client, result.deployed.limits.maxRedirects],
    ["injected_test", INSPIRE_SEARCH_FIELDS, 16 * 1024 * 1024, "BoundedAcquisitionClient", 3]);
  assert.match(result.deployed.acquisitionSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(result.queries.map((query: Record<string, unknown>) => [query.receiptStatus, query.httpStatus, query.complete, query.obtained, query.dispatchedRequests, query.redirects, query.error]),
    [["ok", 200, true, true, 1, 0, null], ["ok", 200, true, true, 1, 0, null]]);
  const [first, second] = result.queries;
  assert.deepEqual([first.hitsReturned, first.summary.withAuthors, first.summary.withoutAuthors, first.summary.withoutPreprintDate, first.summary.keysOutsideFields], [5, 4, 1, 1, []]);
  assert.deepEqual([second.summary.maxAuthors, second.records[0].authorsWithFullName], [2877, 2877]);
  const [file] = await deployment(blindRun, "inspire-probe");
  const text = await fs.readFile(path.join(blindRun, "deployment", file), "utf8");
  for (const secret of [...NAMES, TITLE, ABSTRACT, "1234567", "Fixture J."]) assert.equal(text.includes(secret), false, `the record holds no ${secret}`);

  // Failures: HTTP 500, a response over the per-download limit, no authors on any hit, an unexpected date shape, not JSON.
  // (Each deployed build lies in its own instance directory: a module is imported once per path.)
  const failing = async (reply: () => Response, check: string, build: { maxResponseBytes?: number } = {}) => {
    const { target: variant } = await preparedTarget(t, "f".repeat(64));
    await deployedBuild(variant, build);
    const outcome = await prepare.probeInspire({ target: variant }, { fetchImpl: (async (url: string | URL) => (new URL(String(url)).searchParams.get("q") === prepare.INSPIRE_PROBE_QUERIES.topical ? reply()
      : inspireAnswer(collaboration))) as typeof fetch });
    assert.equal(outcome.passed, false, check);
    assert.equal(outcome.queries[0].checks[check], false, JSON.stringify(outcome.queries[0].checks));
    assert.equal(outcome.queries[1].passed, check !== "withinLimit" || outcome.queries[1].bytes <= (build.maxResponseBytes ?? Infinity));
  };
  await failing(() => inspireAnswer(topical, 500), "http200");
  await failing(() => inspireAnswer(topical), "withinLimit", { maxResponseBytes: 64 });
  await failing(() => inspireAnswer([inspireRecord({ authors: null }), inspireRecord({ authors: 0 })]), "authorsOnAHit");
  await failing(() => inspireAnswer([inspireRecord({ date: "12/2025" })]), "preprintDateShapes");
  await failing(() => new Response("<html>not json</html>", { status: 200 }), "jsonHits");
  // Without the deployed client the probe cannot send the application's request.
  const { target: noClient } = await preparedTarget(t, "f".repeat(64));
  await deployedBuild(noClient);
  await fs.writeFile(path.join(noClient, "server", "dist", "v4", "acquisitionHttp.js"), "export const ACQUISITION_LIMITS = Object.freeze({ maxResponseBytes: 16777216 });\n");
  await assert.rejects(prepare.probeInspire({ target: noClient }, { fetchImpl }), (error: { code?: string; message: string }) => error.code === "DEPLOYED_BUILD" && /BoundedAcquisitionClient/.test(error.message));
  // The fields are the deployed build's, not this checkout's.
  const { target: otherBuild } = await preparedTarget(t, "f".repeat(64));
  await deployedBuild(otherBuild, { fields: "control_number,titles" });
  const other = await prepare.probeInspire({ target: otherBuild }, { fetchImpl });
  assert.deepEqual([other.deployed.fields, other.queries[0].addressChecks.fields, other.queries[0].summary.keysOutsideFields.includes("authors")], ["control_number,titles", true, true]);
});

test("M10b probe-inspire (review 4): the request is the deployed build's own client's, as the application sends a search — a redirect to the official endpoint is followed (before: every redirect failed the probe), a redirect elsewhere is refused, and an answer whose Content-Encoding is not identity is refused as the application refuses it (before: passed, the body as fetch hands it back decoded); the receipt is recorded", { timeout: 60_000 }, async t => {
  const topical = [inspireRecord(), inspireRecord({ authors: 3 })];
  const collaboration = [inspireRecord({ authors: 2877 })];
  const hitsOf = (url: string) => (new URL(url).searchParams.get("q") === prepare.INSPIRE_PROBE_QUERIES.topical ? topical : collaboration);
  const probe = async (reply: (url: string) => Response) => {
    const { target, blindRun } = await preparedTarget(t, "f".repeat(64));
    await deployedBuild(target);
    const urls: string[] = [];
    const outcome = await prepare.probeInspire({ target }, { fetchImpl: (async (url: string | URL) => { urls.push(String(url)); return reply(String(url)); }) as typeof fetch });
    return { outcome, urls, blindRun };
  };
  /* eslint-disable @typescript-eslint/no-explicit-any -- the probe's record is JSON of many shapes */
  const receipts = (outcome: { queries: Record<string, any>[] }) => outcome.queries.map(query => [query.receiptStatus, query.httpStatus, query.dispatchedRequests, query.redirects, query.error]);

  // A 301 to the same official endpoint: the client follows it (at most maxRedirects), and the probe passes.
  const redirected = await probe(url => (new URL(url).searchParams.has("hop") ? inspireAnswer(hitsOf(url))
    : new Response(null, { status: 301, headers: { Location: `${url}&hop=1` } })));
  assert.equal(redirected.outcome.passed, true, JSON.stringify(redirected.outcome.queries.map((query: Record<string, unknown>) => [query.checks, query.error])));
  assert.deepEqual(receipts(redirected.outcome), [["ok", 200, 2, 1, null], ["ok", 200, 2, 1, null]]);
  assert.equal(redirected.urls.length, 4);
  assert.equal(redirected.urls.filter(url => new URL(url).searchParams.has("hop")).length, 2);

  // A redirect away from the official hosts: refused by the client, as in the application.
  const away = await probe(() => new Response(null, { status: 302, headers: { Location: "https://example.org/api/literature" } }));
  assert.equal(away.outcome.passed, false);
  assert.deepEqual(away.outcome.queries.map((query: Record<string, any>) => [query.receiptStatus, query.checks.obtained, /official HTTPS endpoint/.test(query.error ?? "")]),
    [["failed", false, true], ["failed", false, true]]);
  assert.equal(away.urls.length, 2, "nothing is sent to the other host");

  // Content-Encoding gzip (the application asks for identity only and refuses anything else): not obtained, not passed; the
  // body here is the JSON as fetch hands a compressed answer back (decoded), which the probe's own fetch passed before.
  const compressed = await probe(url => new Response(JSON.stringify({ hits: { total: 2, hits: hitsOf(url) } }), { status: 200, headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" } }));
  assert.equal(compressed.outcome.passed, false);
  assert.deepEqual(compressed.outcome.queries.map((query: Record<string, any>) => [query.receiptStatus, query.httpStatus, query.error, query.headers["content-encoding"], query.checks.obtained, query.checks.http200, query.json]),
    [["failed", 200, "unsupported_http_content_encoding", "gzip", false, true, false], ["failed", 200, "unsupported_http_content_encoding", "gzip", false, true, false]]);
  // An answer the client does not obtain is not read, whatever its body holds (the application reads only an obtained answer).
  const unavailable = await probe(url => inspireAnswer(hitsOf(url), 503));
  assert.deepEqual(unavailable.outcome.queries.map((query: Record<string, any>) => [query.passed, query.receiptStatus, query.httpStatus, query.json, query.records.length]),
    [[false, "http_error", 503, false, 0], [false, "http_error", 503, false, 0]]);
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const [file] = await deployment(compressed.blindRun, "inspire-probe");
  const written = JSON.parse(await fs.readFile(path.join(compressed.blindRun, "deployment", file), "utf8"));
  assert.deepEqual([written.passed, written.transport, written.queries[0].headers, written.queries[0].records], [false, "injected_test", { "content-type": "application/json", "content-encoding": "gzip" }, []]);
});

test("M10b probe-inspire (review 5): a body that is not JSON is recorded by the error's name and position, never by its message, which quotes the body around the fault (before: an author's name went into the record that promises none); a body that is not UTF-8 likewise; a request that fails is recorded with the client's error, which names the cause", { timeout: 60_000 }, async t => {
  const collaboration = [inspireRecord({ authors: 2877 })];
  const probe = async (topical: () => Response) => {
    const { target, blindRun } = await preparedTarget(t, "f".repeat(64));
    await deployedBuild(target);
    const outcome = await prepare.probeInspire({ target }, { fetchImpl: (async (url: string | URL) => (new URL(String(url)).searchParams.get("q") === prepare.INSPIRE_PROBE_QUERIES.topical
      ? topical() : inspireAnswer(collaboration))) as typeof fetch });
    const [file] = await deployment(blindRun, "inspire-probe");
    return { outcome, text: await fs.readFile(path.join(blindRun, "deployment", file), "utf8") };
  };
  const json = { status: 200, headers: { "Content-Type": "application/json" } };
  const leaks = ["Doe Jane", "Jane Q", ":Doe"]; // ("full_name" itself is in the recorded fields and address)
  // An unexpected token at an author's name: Node's message quotes about 20 characters around it.
  const token = await probe(() => new Response("{\"hits\":{\"total\":1,\"hits\":[{\"metadata\":{\"authors\":[{\"full_name\":Doe Jane Q\"}]}}]}}", json));
  assert.deepEqual([token.outcome.passed, token.outcome.queries[0].obtained, token.outcome.queries[0].json, token.outcome.queries[0].checks.jsonHits], [false, true, false, false]);
  assert.match(token.outcome.queries[0].readError, /^SyntaxError: not JSON \(/);
  for (const leak of leaks) assert.equal(token.text.includes(leak), false, `the record holds no "${leak}": ${token.outcome.queries[0].readError}`);
  // A body cut off after an author's name: the position only.
  const cut = await probe(() => new Response("{\"hits\":{\"total\":1,\"hits\":[{\"metadata\":{\"authors\":[{\"full_name\":\"Doe Jane Q\"}]", json));
  assert.match(cut.outcome.queries[0].readError, /^SyntaxError: not JSON \((position \d+|it ends before the JSON does)\)$/);
  for (const leak of leaks) assert.equal(cut.text.includes(leak), false, `the record holds no "${leak}"`);
  // Not UTF-8 (the application does not read it).
  const latin = await probe(() => new Response(Buffer.concat([Buffer.from("{\"hits\":{\"total\":1,\"hits\":[{\"metadata\":{\"authors\":[{\"full_name\":\"Doe Jane Q"), Buffer.from([0xe9]), Buffer.from("\"}]}}]}}")]), json));
  assert.equal(latin.outcome.queries[0].readError, "TypeError: not UTF-8 (the application does not read it)");
  for (const leak of leaks) assert.equal(latin.text.includes(leak), false, `the record holds no "${leak}"`);
  // A request that fails: the client's receipt names the cause (in live use the error of the application's own HTTPS request).
  const refused = await probe(() => { throw Object.assign(new Error("connect ECONNREFUSED 192.0.2.1:443"), { code: "ECONNREFUSED" }); });
  assert.deepEqual([refused.outcome.queries[0].receiptStatus, refused.outcome.queries[0].error, refused.outcome.queries[0].readError], ["failed", "connect ECONNREFUSED 192.0.2.1:443", null]);
});

/** Every entry below root without following links: files with size and content, directories, links (with their target). */
async function listing(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (directory: string, prefix: string) => {
    for (const name of (await fs.readdir(directory)).sort()) {
      const full = path.join(directory, name), relative = prefix ? `${prefix}/${name}` : name;
      const info = await fs.lstat(full);
      if (info.isSymbolicLink()) out.push(`${relative} -> ${await fs.readlink(full)}`);
      else if (info.isDirectory()) { out.push(`${relative}/`); await walk(full, relative); }
      else out.push(`${relative} ${info.size} ${(await fs.readFile(full)).toString("base64")}`);
    }
  };
  await walk(root, "");
  return out;
}
const isLink = (file: string) => fs.lstat(file).then(info => info.isSymbolicLink(), () => false);
const present = (file: string) => fs.lstat(file).then(() => true, () => false);
async function removeLink(link: string) {
  try { await fs.unlink(link); } catch (error) { if (["EPERM", "EISDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) await fs.rmdir(link); else throw error; }
}

/**
 * A dry run as prepare --dry-run leaves it, in a repository directory of the test's own (its output/): the instance, with a
 * junction to a dependency directory and its records (the prepare record's run.config is the run.json initRun wrote), and its
 * blind run made by the harness's initRun, with a deployment record. blindRunAt names another blind run directory.
 */
async function dryRunLayout(t: TestContext, blindRunAt?: (paths: { root: string; output: string }) => string) {
  const { run: harness } = await loadBlind();
  const root = await tempDirectory(t);
  const repository = path.join(root, "repo");
  const output = path.join(repository, "output");
  const prep = path.join(output, "lightweight-impl", "M10b", "prep");
  const target = path.join(prep, "dry-run-instance");
  const blindRun = blindRunAt ? blindRunAt({ root, output }) : path.join(prep, "dry-run-blind");
  const dependencies = path.join(root, "dependencies");
  await fs.mkdir(dependencies, { recursive: true });
  await fs.writeFile(path.join(dependencies, ".package-lock.json"), "{}");
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  await fs.mkdir(path.join(target, "app-data", "lightweight", "tasks"), { recursive: true });
  await fs.writeFile(path.join(target, "package.json"), "{}");
  await fs.symlink(dependencies, path.join(target, "node_modules"), "junction");
  const config = await harness.initRun(blindRun, { relayRuntime: path.join(target, "app-data", "live-api", "blind-relay"), relayOrigin: null, relayModel: BLIND_MODEL,
    tasksRoot: path.join(target, "app-data", "lightweight", "tasks"), transcriptRoots: [path.join(root, "claude")], rotation: 5 });
  await fs.mkdir(path.join(blindRun, "deployment"));
  await fs.writeFile(path.join(blindRun, "deployment", "verify-first-call-2026-09-28T12-00-00-000Z.json"), "{}\n");
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", preparedAt: new Date().toISOString(),
    dryRun: true, target, blindRun, packetsRoot: null, run: { dir: blindRun, config } }, null, 2));
  await fs.writeFile(path.join(target, RECORDS, "deploy-record.json"), JSON.stringify({ junctions: [{ link: "node_modules", target: dependencies }] }));
  return { root, repository, output, prep, target, blindRun, dependencies };
}

test("M10b cleanup-dry-run (review 4): the dry run's blind run is removed only when it is the run prepare made and nothing else — a parent directory holding earlier instances and runs, a directory that cannot be walked, an entry a blind run does not have, another run.json or instance records in it, a changed run.json, a link, or --evidence inside it refuse (UNSAFE_CLEANUP, INVALID_OPTION) before anything is copied, unlinked or removed; then the dry run is removed; prepare refuses a blind run that holds the instance", { timeout: 60_000 }, async t => {
  // The finding: the blind run is the parent directory output/lightweight-validation, beside earlier evidence without junctions
  // (before: removed whole, run-01 and run-01-blind with it).
  const parent = await dryRunLayout(t, ({ output }) => path.join(output, "lightweight-validation"));
  for (const [relative, text] of [["run-01/.lightweight-instance/blind-prepare-record.json", "{}"], ["run-01/app-data/lightweight/tasks/lw-x/run/state.json", "{}"],
    ["run-01-blind/run.json", "{}"], ["run-01-blind/audit-final-2026-09-28T01-32-44-490Z.json", "{}"], ["shared-notes/notes.txt", "notes"]] as const) {
    await fs.mkdir(path.dirname(path.join(parent.blindRun, relative)), { recursive: true });
    await fs.writeFile(path.join(parent.blindRun, relative), text);
  }
  const parentBefore = await listing(parent.blindRun);
  const targetBefore = await listing(parent.target);
  await assert.rejects(prepare.cleanupDryRun({ target: parent.target, evidence: path.join(parent.root, "evidence") }, { repository: parent.repository }),
    (error: { code?: string; message: string }) => error.code === "UNSAFE_CLEANUP" && /run-01, run-01-blind, shared-notes/.test(error.message) && /nothing was copied, unlinked or removed/.test(error.message));
  assert.deepEqual(await listing(parent.blindRun), parentBefore, "the parent directory and the earlier evidence in it are as they were");
  assert.deepEqual(await listing(parent.target), targetBefore, "the instance is as it was, its junction still there");
  assert.equal(await isLink(path.join(parent.target, "node_modules")), true);
  assert.equal(await present(path.join(parent.root, "evidence")), false, "nothing was copied");

  const dry = await dryRunLayout(t);
  const cleanup = (evidence?: string) => prepare.cleanupDryRun({ target: dry.target, ...(evidence ? { evidence } : {}) }, { repository: dry.repository });
  const refused = async (code: string, reason: RegExp, label: string, evidence?: string) => {
    await assert.rejects(cleanup(evidence), (error: { code?: string; message: string }) => error.code === code && reason.test(error.message), label);
    assert.equal(await isLink(path.join(dry.target, "node_modules")), true, `${label}: the junction is still there`);
    assert.equal(await present(path.join(dry.blindRun, "run.json")), true, `${label}: the blind run is still there`);
  };
  await fs.mkdir(path.join(dry.blindRun, "state", "req-0001"), { recursive: true });
  await fs.writeFile(path.join(dry.blindRun, "state", "req-0001", "answer.txt"), "answer");

  // A directory in the blind run that cannot be read (before: the walk's error was swallowed and both trees were removed).
  const unreadable = path.join(dry.blindRun, "state", "req-0001");
  const patched = fs as unknown as { readdir: (directory: unknown, options?: unknown) => Promise<unknown> };
  const readdir = patched.readdir;
  patched.readdir = async (directory: unknown, options?: unknown) => {
    if (path.resolve(String(directory)) === unreadable) throw Object.assign(new Error(`EPERM: operation not permitted, scandir '${String(directory)}'`), { code: "EPERM", path: String(directory) });
    return readdir.call(fs, directory, options);
  };
  try { await refused("UNSAFE_CLEANUP", /cannot be walked \(EPERM/, "a directory that cannot be read"); }
  finally { patched.readdir = readdir; }

  // --evidence inside the blind run would be removed with it.
  await refused("INVALID_OPTION", /--evidence .* lies inside what is removed/, "evidence inside the blind run", path.join(dry.blindRun, "records"));
  assert.equal(await present(path.join(dry.blindRun, "records")), false, "nothing was copied");
  // An entry a blind run does not have; another run or instance records below it; a link; a run.json that is not prepare's.
  const runJson = path.join(dry.blindRun, "run.json");
  const runBytes = await fs.readFile(runJson);
  const cases: [string, () => Promise<unknown>, () => Promise<unknown>, RegExp][] = [
    ["an entry a blind run does not have", () => fs.writeFile(path.join(dry.blindRun, "notes.txt"), "x"), () => fs.rm(path.join(dry.blindRun, "notes.txt")), /holds 1 entry that a blind run does not have \(notes\.txt\)/],
    ["another run.json", () => fs.writeFile(path.join(unreadable, "run.json"), "{}"), () => fs.rm(path.join(unreadable, "run.json")), /holds another run or instance/],
    ["instance records", () => fs.mkdir(path.join(dry.blindRun, "packets", "x", RECORDS), { recursive: true }), () => fs.rm(path.join(dry.blindRun, "packets", "x"), { recursive: true }), /holds another run or instance/],
    ["a link", () => fs.symlink(dry.dependencies, path.join(dry.blindRun, "deployment", "linked"), "junction"), () => removeLink(path.join(dry.blindRun, "deployment", "linked")), /holds link\(s\)/],
    ["a run.json other than prepare's", () => fs.writeFile(runJson, runBytes.toString("utf8").replace(/"createdAt": "[^"]+"/, "\"createdAt\": \"2020-01-01T00:00:00.000Z\"")),
      () => fs.writeFile(runJson, runBytes), /run\.json other than the one this dry run's prepare wrote/],
  ];
  for (const [label, make, undo, reason] of cases) {
    await make();
    await refused("UNSAFE_CLEANUP", reason, label);
    await undo();
  }
  assert.deepEqual(await fs.readFile(runJson), runBytes);

  // The dry run itself: the instance (its junction unlinked first, the dependency directory kept) and its blind run are removed.
  const evidence = path.join(dry.root, "evidence");
  const result = await cleanup(evidence);
  assert.deepEqual([result.removed, result.blindRunRemoved, result.junctionsUnlinked, result.blindRunLeft], [dry.target, dry.blindRun, ["node_modules"], undefined]);
  assert.deepEqual([await present(dry.target), await present(dry.blindRun), await present(dry.prep), await present(path.join(dry.dependencies, ".package-lock.json"))], [false, false, true, true]);
  assert.deepEqual((await fs.readdir(evidence)).sort(), ["blind-prepare-record.json", "blind-run.json", "deploy-record.json"]);

  // A blind run outside <repo>/output/ is left in place (as before), with the reason.
  const outside = await dryRunLayout(t, ({ root }) => path.join(root, "outside-blind"));
  const left = await prepare.cleanupDryRun({ target: outside.target }, { repository: outside.repository });
  assert.deepEqual([left.blindRunRemoved, /outside <repo>\/output/.test(left.blindRunLeft), await present(outside.target), await present(path.join(outside.blindRun, "run.json"))], [null, true, false, true]);

  // prepare (before anything is exported): a blind run directory that would hold the instance.
  await assert.rejects(prepare.checkBlindLocations({ target: path.join(dry.root, "holder", "instance"), blindRun: path.join(dry.root, "holder"), packetsRoot: null, dryRun: true }),
    (error: { code?: string; message: string }) => error.code === "INVALID_OPTION" && /must not lie inside the blind run/.test(error.message));
});

/**
 * A target as a prepare that failed after the export leaves it (review fix batch 5), in a repository directory of the test's own
 * (its output/lightweight-validation/): the export with its two junctions into dependency directories and its records (deploy
 * record, deploy log, prepare-started.json, no prepare record), a carry staging directory beside it, and the blind run and packets
 * root that initRun made (prepare's step 8; blindRunExisted: the blind run directory was there, empty, before prepare).
 */
async function incompleteLayout(t: TestContext, options: { blindRunExisted?: boolean } = {}) {
  const { run: harness } = await loadBlind();
  const root = await tempDirectory(t);
  const repository = path.join(root, "repo");
  const validation = path.join(repository, "output", "lightweight-validation");
  const target = path.join(validation, "run-02");
  const blindRun = path.join(validation, "run-02-blind");
  const packetsRoot = path.join(root, "bp-0a1b2c3d");
  const dependencies = path.join(root, "dependencies"), serverDependencies = path.join(root, "server-dependencies");
  for (const directory of [dependencies, serverDependencies]) {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, ".package-lock.json"), "{}");
  }
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  await fs.mkdir(path.join(target, "server"), { recursive: true });
  await fs.mkdir(path.join(target, "app-data"), { recursive: true });
  await fs.writeFile(path.join(target, "package.json"), "{}");
  await fs.symlink(dependencies, path.join(target, "node_modules"), "junction");
  await fs.symlink(serverDependencies, path.join(target, "server", "node_modules"), "junction");
  const staging = `${target}.carry-staging-${randomUUID()}`;
  await fs.mkdir(path.join(staging, "cache"), { recursive: true });
  await fs.writeFile(path.join(staging, "cache", "response.bin"), "staged");
  await fs.writeFile(path.join(target, RECORDS, "deploy-record.json"), JSON.stringify({ junctions: [{ link: "node_modules", target: dependencies }, { link: "server/node_modules", target: serverDependencies }] }));
  await fs.writeFile(path.join(target, RECORDS, "prepare-deploy.log"), "export output\n--- stderr ---\n");
  const markerFile = path.join(target, RECORDS, "prepare-started.json");
  const marker = { schemaVersion: "lightweight-blind-prepare-started-v1", startedAt: new Date().toISOString(), target, commit: "c".repeat(40), dryRun: false, blindRun,
    blindRunExisted: options.blindRunExisted === true, packetsRoot, carry: { taskId: `lw-${randomUUID()}`, staging, files: 1, bytes: 6 } };
  await fs.writeFile(markerFile, JSON.stringify(marker));
  if (options.blindRunExisted) await fs.mkdir(blindRun, { recursive: true });
  await harness.initRun(blindRun, { relayRuntime: path.join(target, "app-data", "live-api", "blind-relay"), relayOrigin: null, relayModel: BLIND_MODEL,
    tasksRoot: path.join(target, "app-data", "lightweight", "tasks"), transcriptRoots: [path.join(root, "claude")], rotation: 5, packetsRoot });
  return { root, repository, validation, target, blindRun, packetsRoot, staging, dependencies, serverDependencies, markerFile, marker };
}

test("M10b abandon-prepare (review 5): a target that prepare exported and did not complete is removed with its junctions unlinked first (the dependency directories stay), its records copied out, and what this prepare made for it (the carry staging directory, a blind run holding only what its init made, an empty packets root) removed; anything else refuses before anything is copied, unlinked or removed (before: no command removed such a target)", { timeout: 60_000 }, async t => {
  const layout = await incompleteLayout(t);
  const { target, repository } = layout;
  const everything = async () => [...await listing(layout.validation), ...await listing(layout.staging), ...await listing(layout.packetsRoot), `evidence ${await present(path.join(layout.root, "evidence"))}`];
  const refused = async (code: string, reason: RegExp, label: string, options: { target?: string; evidence?: string; repository?: string } = {}) => {
    const before = await everything();
    await assert.rejects(prepare.abandonPrepare({ target: options.target ?? target, ...(options.evidence ? { evidence: options.evidence } : {}) }, { repository: options.repository ?? repository }),
      (error: { code?: string; message: string }) => error.code === code && reason.test(error.message) && /nothing was copied, unlinked or removed/i.test(error.message), label);
    assert.deepEqual(await everything(), before, `${label}: nothing changed`);
    assert.deepEqual([await isLink(path.join(target, "node_modules")), await isLink(path.join(target, "server", "node_modules"))], [true, true], `${label}: the junctions are still there`);
  };
  const markerBytes = await fs.readFile(layout.markerFile);
  const withMarker = async (label: string, change: () => Promise<unknown>, code: string, reason: RegExp) => {
    await change();
    try { await refused(code, reason, label); } finally { await fs.writeFile(layout.markerFile, markerBytes); }
  };

  await refused("INVALID_OPTION", /outside <repo>\/output/, "a target outside <repo>/output/", { repository: path.join(layout.root, "other-repo") });
  await withMarker("a completed prepare (a prepare record)", () => fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), "{}"), "NOT_ABANDONABLE", /has a prepare record/);
  await fs.rm(path.join(target, RECORDS, "blind-prepare-record.json"));
  await withMarker("no prepare-started.json", () => fs.rm(layout.markerFile), "NOT_ABANDONABLE", /prepare-started\.json cannot be read/);
  await withMarker("a record of another target", () => fs.writeFile(layout.markerFile, JSON.stringify({ ...layout.marker, target: path.join(layout.validation, "run-01") })), "NOT_ABANDONABLE", /not the record prepare writes for this target/);
  await withMarker("a staging directory that is not beside the target", () => fs.writeFile(layout.markerFile, JSON.stringify({ ...layout.marker, carry: { ...layout.marker.carry, staging: path.join(layout.root, `elsewhere.carry-staging-${randomUUID()}`) } })),
    "UNSAFE_CLEANUP", /not a carry staging directory beside the target/);
  // A link the export did not make (one into earlier evidence would be followed by a recursive delete).
  await fs.symlink(layout.dependencies, path.join(target, "app-data", "linked"), "junction");
  await refused("UNSAFE_CLEANUP", /link\(s\) the export did not make/, "a link the export did not make");
  await removeLink(path.join(target, "app-data", "linked"));
  await refused("INVALID_OPTION", /--evidence .* lies inside what is removed/, "--evidence inside the target", { evidence: path.join(target, "records") });
  await refused("INVALID_OPTION", /--evidence .* lies inside what is removed/, "--evidence inside the staging directory", { evidence: path.join(layout.staging, "records") });
  await refused("INVALID_OPTION", /--evidence .* lies inside what is removed/, "--evidence inside the blind run", { evidence: path.join(layout.blindRun, "records") });

  // The incomplete target is removed: the junctions unlinked first, the dependency directories kept, the records copied out.
  const evidence = path.join(layout.root, "evidence");
  const result = await prepare.abandonPrepare({ target, evidence }, { repository });
  assert.deepEqual([result.abandoned, result.junctionsUnlinked, result.stagingRemoved, result.blindRunRemoved, result.packetsRootRemoved, result.targetGone, result.dependenciesIntact, result.blindRunLeft],
    [target, ["node_modules", "server/node_modules"], layout.staging, "removed", layout.packetsRoot, true, true, undefined]);
  assert.deepEqual(result.evidenceCopied, ["deploy-record.json", "prepare-deploy.log", "prepare-started.json"]);
  assert.deepEqual((await fs.readdir(evidence)).sort(), ["deploy-record.json", "prepare-deploy.log", "prepare-started.json"]);
  assert.deepEqual([await present(target), await present(layout.staging), await present(layout.blindRun), await present(layout.packetsRoot), await present(layout.validation)], [false, false, false, false, true]);
  assert.deepEqual([await fs.readFile(path.join(layout.dependencies, ".package-lock.json"), "utf8"), await fs.readFile(path.join(layout.serverDependencies, ".package-lock.json"), "utf8")], ["{}", "{}"]);
  // Nothing is left to abandon.
  await assert.rejects(prepare.abandonPrepare({ target }, { repository }), { code: "NOT_ABANDONABLE" });

  // A blind run directory that was there, empty, before prepare is emptied, not removed; one that holds more than init made is left.
  const existed = await incompleteLayout(t, { blindRunExisted: true });
  const kept = await prepare.abandonPrepare({ target: existed.target }, { repository: existed.repository });
  assert.deepEqual([kept.blindRunRemoved, await fs.readdir(existed.blindRun), await present(existed.target)], ["emptied (it existed, empty, before prepare)", [], false]);
  const more = await incompleteLayout(t);
  await fs.mkdir(path.join(more.blindRun, "deployment"));
  await fs.writeFile(path.join(more.blindRun, "deployment", "verify-instance-2026-09-28T12-00-00-000Z.json"), "{}");
  const left = await prepare.abandonPrepare({ target: more.target }, { repository: more.repository });
  assert.deepEqual([left.blindRunRemoved, /deployment/.test(left.blindRunLeft), await present(path.join(more.blindRun, "run.json")), await present(more.target), await present(more.staging)], [null, true, true, false, false]);
  // A blind run whose run.json audits another instance's tasks is not this prepare's: left.
  const foreign = await incompleteLayout(t);
  const runFile = path.join(foreign.blindRun, "run.json");
  await fs.writeFile(runFile, JSON.stringify({ ...JSON.parse(await fs.readFile(runFile, "utf8")), tasksRoot: path.join(foreign.validation, "run-01", "app-data", "lightweight", "tasks") }));
  const other = await prepare.abandonPrepare({ target: foreign.target }, { repository: foreign.repository });
  assert.deepEqual([other.blindRunRemoved, /not this target's/.test(other.blindRunLeft), await present(runFile), await present(foreign.target)], [null, true, true, false]);
});
