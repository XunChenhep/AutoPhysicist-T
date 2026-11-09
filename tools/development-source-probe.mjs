/** Explicit, isolated real-provider development check. Never creates or resumes a research task. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { checkBuiltReleaseContract } from "./release-contract.mjs";
import { BACKEND_ORIGIN, FRONTEND_ORIGIN } from "../shared/local-runtime.mjs";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const outputRoot = path.join(root, "output", "development-source-probes");
const sha = value => createHash("sha256").update(value).digest("hex");
const usage = "Use prepare --origin v4-ID --revision N --origin-attempt ID --evaluation v4-devprobe-NAME --attempt dev-attempt-NAME [--source-assessment current]; prepare-correction --evaluation v4-devprobe-NAME --previous-attempt dev-attempt-NAME --attempt dev-attempt-NEW; or dispatch|inspect|recover|prepare-case|import-case --evaluation v4-devprobe-NAME --attempt dev-attempt-NAME. Source assessment explicitly prepares a new native compact request; old prepared prompts and rejected answers are never converted. Correction inherits its saved prior profile. Only dispatch sends one real provider request. Case import replays a validated Ledger locally in its isolated development namespace; no formal research task is created or modified.";

export function parseDevelopmentProbeArguments(args) {
  if (args.length === 1 && args[0] === "--help") return { mode: "help" };
  const [mode, ...options] = args;
  assert(["prepare", "prepare-correction", "dispatch", "inspect", "recover", "prepare-case", "import-case"].includes(mode), usage);
  const parsed = { mode };
  for (let i = 0; i < options.length; i += 2) {
    const key = options[i]?.slice(2), value = options[i + 1];
    assert(options[i]?.startsWith("--") && ["origin", "revision", "origin-attempt", "evaluation", "attempt", "previous-attempt", "source-assessment"].includes(key)
      && typeof value === "string" && !value.startsWith("--") && !Object.hasOwn(parsed, key), usage);
    parsed[key] = value;
  }
  const names = mode === "prepare" ? ["mode", "origin", "revision", "origin-attempt", "evaluation", "attempt"]
    : mode === "prepare-correction" ? ["mode", "evaluation", "previous-attempt", "attempt"] : ["mode", "evaluation", "attempt"];
  if (mode === "prepare" && Object.hasOwn(parsed, "source-assessment")) {
    assert.equal(parsed["source-assessment"], "current", "Only an explicit current Source assessment profile is supported.");
    names.push("source-assessment");
  }
  assert.deepEqual(Object.keys(parsed).sort(), names.sort(), usage);
  assert(/^v4-devprobe-[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(parsed.evaluation), "Invalid development evaluation identity.");
  assert(/^dev-attempt-[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(parsed.attempt), "Invalid development attempt identity.");
  if (mode === "prepare-correction") {
    assert(/^dev-attempt-[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(parsed["previous-attempt"]), "Invalid previous development attempt identity.");
    assert.notEqual(parsed["previous-attempt"], parsed.attempt, "A correction cannot replace its prior attempt.");
  }
  if (mode === "prepare") {
    assert(/^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,150}$/.test(parsed.origin), "Invalid original session identity.");
    assert(/^(0|[1-9][0-9]*)$/.test(parsed.revision) && Number.isSafeInteger(Number(parsed.revision)), "Invalid historical revision.");
    assert(/^[A-Za-z0-9][A-Za-z0-9_:-]{0,159}$/.test(parsed["origin-attempt"]), "Invalid original attempt identity.");
  }
  return parsed;
}

async function getLocal(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: "error" });
  assert.equal(response.status, 200, "The local read failed; no provider retry or mutation was performed.");
  return response.json();
}
async function requireLiveRelease(release) {
  for (const url of [`${BACKEND_ORIGIN}/api/health`, `${FRONTEND_ORIGIN}/__autophysicist`]) {
    const health = await getLocal(url);
    assert.equal(health.projectRoot, root);
    assert.equal(health.releaseContract.fingerprint, release.fingerprint, "Deploy the verified matching release at an idle checkpoint first.");
  }
}
async function requireResearchIdle() {
  const listing = await getLocal(`${BACKEND_ORIGIN}/api/v4/sessions`);
  assert.deepEqual(listing.issues, [], "Session integrity must be reviewed before developer dispatch.");
  const projects = await getLocal(`${BACKEND_ORIGIN}/api/v4/workspace/projects`);
  const ids = [...new Set([...listing.sessions.filter(item => item.status !== "terminal"), ...projects.drafts].map(item => item.id))];
  for (const id of ids) {
    assert(/^v4-[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id));
    const view = await getLocal(`${BACKEND_ORIGIN}/api/v4/workspace/projects/${id}`);
    assert.equal(view.runtime.busy, false); assert.equal(view.runtime.autoResearchEnabled, false);
    if (view.session) {
      assert.equal(view.session.activeAttemptId, null); assert.equal(view.session.activeCommandKey, null);
      assert(!view.session.pendingWorkspaceTool);
      assert(!view.runtime.automatic?.receipts.some(item => item.status === "dispatching"));
    }
  }
}
async function readPlain(filename) {
  const info = await fs.lstat(filename);
  assert(info.isFile() && !info.isSymbolicLink(), "Only a regular local data file is permitted.");
  return fs.readFile(filename, "utf8");
}
async function modules() {
  const load = relative => import(pathToFileURL(path.join(root, "server", "dist", relative)).href);
  const [probe, transport, compact, journal, blob] = await Promise.all([
    load("v4/developmentSourceProbe.js"), load("v4/automaticTransport.js"), load("v4/compactSessionStore.js"),
    load("v4/sessionStore.js"), load("v4/blobStore.js"),
  ]);
  return { ...probe, ...transport, ...compact, ...journal, ...blob };
}
async function originalSnapshot(args, api) {
  const directory = path.join(root, "app-data", "v4", "sessions");
  const journal = new api.V4SessionStore(directory);
  // Verify the real complete journal chain first. No private controller method or mutation is used.
  assert(await journal.read(args.origin), "Original research does not exist.");
  const record = JSON.parse(await readPlain(path.join(directory, args.origin, `revision-${args.revision}.json`)));
  assert.equal(record.sessionId, args.origin); assert.equal(record.revision, Number(args.revision));
  assert.equal(record.payloadSha256, sha(JSON.stringify(record.session)), "Original revision payload changed.");
  const readOnly = { rootPath: directory, read: async id => {
    assert.equal(id, args.origin); return structuredClone(record.session);
  }, create: async () => { throw new Error("Historical probe reader cannot create a session."); },
  commit: async () => { throw new Error("Historical probe reader cannot change a session."); } };
  const hydrated = await new api.CompactSessionStore({ store: readOnly,
    blobs: new api.V4BlobStore({ rootPath: path.join(root, "app-data", "v4", "blobs") }) }).read(args.origin);
  assert(hydrated); return { revisionRecord: record, verifiedSnapshot: hydrated };
}
async function modelRegistry() {
  // StorageService's original runtime root is based on server cwd at module load.
  process.chdir(path.join(root, "server"));
  const { StorageService } = await import(pathToFileURL(path.join(root, "server", "dist", "services", "storage.js")).href);
  return new StorageService();
}
function requireDeepSeek(model) {
  assert(model && model.id === "deepseek" && model.provider === "openai-compatible"
    && model.model === "deepseek-flash" && model.baseUrl === "https://api.deepseek.com", "Keep the exact user-selected saved official DeepSeek model.");
}
export function publicDevelopmentProbeSummary(result) {
  // Never expose raw provider bodies, source text or registry/credential objects.
  const checkpoint = result?.checkpoint?.value ?? (result?.schemaVersion === "v4-development-source-checkpoint-v1" ? result : null);
  return { mode: "development_only", formalAccepted: false, state: result?.state ?? (result === null ? "not_found" : null),
    caseId: checkpoint?.caseId ?? result?.claim?.value?.probe?.caseId,
    attemptId: checkpoint?.attemptId ?? result?.claim?.value?.probe?.attemptId, status: checkpoint?.status,
    hold: checkpoint?.hold, disposition: checkpoint?.result?.disposition ?? null,
    issueCount: checkpoint?.issues?.length ?? 0, usage: checkpoint?.usage,
    checkpointPath: result?.paths?.checkpoint ?? null };
}
export async function runDevelopmentProbe(args) {
  if (args.mode === "help") { console.log(usage); return; }
  const api = await modules();
  const preparedPath = path.join(outputRoot, "prepared", args.evaluation, `${args.attempt}.json`);
  if (["inspect", "recover"].includes(args.mode)) {
    const probe = JSON.parse(await readPlain(preparedPath));
    if (args.mode === "recover") {
      const release = await checkBuiltReleaseContract(root);
      assert.equal(probe.implementationSha256, release.fingerprint,
        "Recovery must use the recorded implementation; inspect is passive, but cross-version revalidation needs a separately labelled development attempt.");
    }
    const input = { outputRoot, caseId: probe.caseId, attemptId: args.attempt };
    const result = args.mode === "inspect" ? await api.inspectDevelopmentSourceProbe(input) : await api.recoverDevelopmentSourceProbe(input);
    console.log(JSON.stringify(publicDevelopmentProbeSummary(result))); return;
  }
  const release = await checkBuiltReleaseContract(root);
  await requireLiveRelease(release);
  if (["prepare-case", "import-case"].includes(args.mode)) {
    const probe = JSON.parse(await readPlain(preparedPath));
    assert.equal(probe.evaluationId, args.evaluation); assert.equal(probe.attemptId, args.attempt);
    // A newly verified local adapter may replay an older timely complete result.
    // The case manifest binds both releases; the old request/raw/checkpoint are not regenerated or overwritten.
    await requireResearchIdle();
    const snapshots = await originalSnapshot({ origin: probe.origin.sessionId, revision: String(probe.origin.revision) }, api);
    const research = await import(pathToFileURL(path.join(root, "server/dist/v4/developmentResearchCase.js")).href);
    const input = { ...snapshots, source: { outputRoot, caseId: probe.caseId, attemptId: probe.attemptId }, implementationSha256: release.fingerprint };
    const result = args.mode === "prepare-case" ? await research.prepareDevelopmentResearchCase(input) : await research.importDevelopmentResearchCase(input);
    console.log(JSON.stringify({ mode: args.mode, providerCalled: false, formalAccepted: false, publicationReady: false,
      caseId: probe.caseId, sessionId: probe.evaluationId,
      stageId: args.mode === "prepare-case" ? result.replayRevisions.at(-1)?.stageId : result.ready.stageId,
      ...(args.mode === "prepare-case" ? { preparedLocally: true, persisted: false } : { imported: true }) })); return;
  }
  if (args.mode === "prepare-correction") {
    const priorPath = path.join(outputRoot, "prepared", args.evaluation, `${args["previous-attempt"]}.json`);
    const previous = JSON.parse(await readPlain(priorPath));
    assert.equal(previous.evaluationId, args.evaluation); assert.equal(previous.attemptId, args["previous-attempt"]);
    const snapshots = await originalSnapshot({ origin: previous.origin.sessionId, revision: String(previous.origin.revision) }, api);
    const registry = await modelRegistry(), model = (await registry.readModelsForDisplay()).find(item => item.id === "deepseek");
    requireDeepSeek(model); assert(model.hasStoredApiKey, "Save the intended API credential before developer dispatch.");
    const probe = await api.prepareDevelopmentSourceCorrection({ ...snapshots, originAttemptId: previous.origin.attemptId,
      evaluationId: args.evaluation, attemptId: args.attempt, model: api.automaticModelBinding(model),
      ...(previous.request.sourceAssessmentPolicy ? { sourceAssessment: "current" } : {}),
      implementationSha256: release.fingerprint, outputRoot, previousAttemptId: args["previous-attempt"] });
    await api.requireV4BlobDirectory(path.dirname(preparedPath), true);
    await fs.writeFile(preparedPath, JSON.stringify(probe, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    console.log(JSON.stringify({ prepared: true, correction: true, providerCalled: false, formalAccepted: false,
      preparedPath, caseId: probe.caseId, evaluationId: args.evaluation, attemptId: args.attempt,
      previousAttemptId: args["previous-attempt"], release: release.fingerprint })); return;
  }
  if (args.mode === "prepare") {
    const snapshots = await originalSnapshot(args, api);
    const registry = await modelRegistry(), model = (await registry.readModelsForDisplay()).find(item => item.id === "deepseek");
    requireDeepSeek(model); assert(model.hasStoredApiKey, "Save the intended API credential before developer dispatch.");
    const probe = api.prepareDevelopmentSourceProbe({ ...snapshots, originAttemptId: args["origin-attempt"],
      evaluationId: args.evaluation, attemptId: args.attempt, model: api.automaticModelBinding(model), implementationSha256: release.fingerprint,
      ...(args["source-assessment"] === "current" ? { sourceAssessment: "current" } : {}) });
    await api.requireV4BlobDirectory(path.dirname(preparedPath), true);
    await fs.writeFile(preparedPath, JSON.stringify(probe, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    console.log(JSON.stringify({ prepared: true, providerCalled: false, formalAccepted: false, preparedPath, caseId: probe.caseId,
      evaluationId: args.evaluation, attemptId: args.attempt, release: release.fingerprint,
      sourceAssessmentPolicy: probe.request.sourceAssessmentPolicy ?? null })); return;
  }
  const probe = JSON.parse(await readPlain(preparedPath));
  assert.equal(probe.implementationSha256, release.fingerprint, "Prepared developer prompt belongs to a different implementation; do not silently regenerate or resend it.");
  await requireResearchIdle();
  const snapshots = await originalSnapshot({ origin: probe.origin.sessionId, revision: String(probe.origin.revision) }, api);
  const preparation = { ...snapshots, originAttemptId: probe.origin.attemptId,
    evaluationId: args.evaluation, attemptId: args.attempt, model: probe.model, implementationSha256: release.fingerprint,
    ...(probe.request.sourceAssessmentPolicy ? { sourceAssessment: "current" } : {}) };
  const verifiedProbe = probe.correction
    ? await api.prepareDevelopmentSourceCorrection({ ...preparation, outputRoot, previousAttemptId: probe.correction.previousAttemptId })
    : api.prepareDevelopmentSourceProbe(preparation);
  assert.deepEqual(probe, verifiedProbe, "Prepared probe no longer exactly binds the original immutable inputs and current preparation rules. Nothing was silently replaced or dispatched.");
  const registry = await modelRegistry();
  const result = await api.dispatchDevelopmentSourceProbe(probe, { outputRoot, resolveModel: async id => {
    assert.equal(id, "deepseek");
    const model = (await registry.loadModelsForRuntime()).find(item => item.id === id);
    requireDeepSeek(model); assert(typeof model.apiKey === "string" && model.apiKey.trim(), "The saved runtime credential is unavailable.");
    return model;
  } });
  console.log(JSON.stringify(publicDevelopmentProbeSummary(result)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runDevelopmentProbe(parseDevelopmentProbeArguments(process.argv.slice(2))).catch(error => {
    console.error(JSON.stringify({ stopped: true, automaticRetry: false,
      message: error instanceof assert.AssertionError ? String(error.message).slice(0, 900)
        : "Development probe stopped. Inspect its retained local checkpoint/claim before any further action; no automatic retry was started." }));
    process.exitCode = 1;
  });
}
