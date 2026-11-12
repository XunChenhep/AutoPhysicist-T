// SYNTHETIC / NOT RESEARCH. Only neutral DTOs and owned temporary files.
// The pure inspector produces an untrusted candidate, never a stock replay or
// author-admission witness. No HTTP, control, Native, interpreter or real task.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const typed = await import(pathToFileURL(path.join(blindRoot, "codexTypedBusyContinuation.mjs")).href);
const stock = await import(pathToFileURL(path.join(blindRoot, "auto-codex.mjs")).href);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- malformed neutral DTOs exercise plain-ESM validators
type Json = Record<string, any>;
const raw = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const sha = (value: Buffer) => createHash("sha256").update(value).digest("hex");
const h = (value: number) => createHash("sha256").update(`neutral-${value}`).digest("hex");
const task = "lw-00000000-0000-4000-8000-000000000001";
const neutralRoot = path.resolve(path.parse(process.cwd()).root, "neutral-typed-busy-never-created");
const ref = (file: string, bytes: Buffer) => ({ file, sha256: sha(bytes) });
const marker = (seq: number) => ({ action: "auto-on", accepted: true, seq });
const permission = (run: string, n: number) => {
  const req = `req-${String(n).padStart(4, "0")}`;
  return { req, proof: { file: path.join(run, "state", req, "codex.provider-busy.retry.json"), sha256: h(100 + n) } };
};

function fixture(): Json {
  const run = path.join(neutralRoot, "blind-run"), adapter = { fingerprint: h(1), driverSha256: h(2), nodeSha256: h(3) };
  const source = { kind: "fresh", inheritedPrefix: [], identitySha256: h(4) };
  const oldBudget = { requestLimit: 24, roundCap: 8, modelId: "synthetic-relay", stopAfterStageId: "evidence_synthesis" };
  const hardBudget = { ...oldBudget, requestLimit: 36 }, savedBudget = { ...hardBudget, stopAfterStageId: null };
  const first = permission(run, 1), second = permission(run, 2);
  const head = (records: number) => ({ records, sha256: h(200 + records), runSha256: h(5) });
  const common = (epoch: number, records: number, budget: Json) => ({ run, task, epoch,
    predecessor: { file: path.join(run, "auto-codex", `neutral-e${epoch - 1}.json`), sha256: h(300 + epoch) },
    previousAdapter: adapter, currentAdapter: adapter, head: head(records), source, budget, autoOn: { seq: 3 } });
  const permits: Json[] = [
    { ...common(2, 12, oldBudget), schemaVersion: "lightweight-auto-codex-supervision-v1", kind: "provider-busy-retry-continuation", retry: first },
    { ...common(3, 15, hardBudget), schemaVersion: "lightweight-auto-codex-supervision-v3", kind: "checkpoint-budget-continuation",
      checkpointProof: { file: path.join(run, "checkpoints", "neutral-hard", "proof.json"), sha256: h(401) },
      priorSupervision: null, retries: [first], newAutoOn: { seq: 15 } },
    { ...common(4, 20, savedBudget), schemaVersion: "lightweight-auto-codex-supervision-v4", kind: "saved-stage-boundary-continuation",
      checkpointProof: { file: path.join(run, "checkpoints", "neutral-saved", "proof.json"), sha256: h(402) },
      priorSupervision: null, retries: [first], priorCheckpointAutoOn: { seq: 15 }, newAutoOn: { seq: 20 } },
    { ...common(5, 23, savedBudget), schemaVersion: "lightweight-auto-codex-supervision-v2", kind: "provider-busy-retry-continuation",
      priorSupervision: null, additionalRetries: [first], retry: second },
  ];
  const chain = Array.from({ length: 23 }, (_, i): Json => ({ seq: i + 1, sha256: h(201 + i), previousSha256: h(200 + i), kind: "neutral_fixture" }));
  const on = (seq: number) => Object.assign(chain[seq - 1], { kind: "operator_input", inputKind: "auto_on", control: {
    action: "auto-on", task, accepted: true, status: 200, method: "POST", path: `/api/v4/lightweight/tasks/${task}/auto`, body: { enabled: true },
    releaseHeader: h(6), operatorEvents: [], intent: `control-intents/intent-neutral-${seq}.json`,
  }, evidence: { [`control-intents/intent-neutral-${seq}.json`]: h(500 + seq) } });
  [3, 15, 20].forEach(on);
  const replays = [1, 2].map(i => {
    const permit = permits[i], afterHead = head(i === 1 ? 13 : 18), seq = afterHead.records + 1;
    const proof = { taskId: task, run, source, beforeBudget: permits[i - 1].budget, afterBudget: permit.budget, afterHead,
      reason: i === 1 ? "hard-request-budget" : "saved-stage-boundary-clear", qualified: false, passedUnattended: false,
      launchAuthorized: false, strictHistoricalVerdictsChanged: false };
    const recordRaw = raw({ proof }); permit.checkpointProof.sha256 = sha(recordRaw);
    const action = i === 1 ? "codex_checkpoint_budget_transition" : "codex_saved_stage_boundary_transition";
    const key = path.relative(run, permit.checkpointProof.file).split(path.sep).join("/");
    Object.assign(chain[seq - 1], { kind: "recovery", action, evidence: { [key]: permit.checkpointProof.sha256 } });
    return { reference: permit.checkpointProof, qualified: true, passedUnattended: false, recordRaw, proof, registered: chain[seq - 1] };
  });
  const documents: Json[] = [];
  for (const [i, permit] of permits.entries()) {
    if (i) permit.priorSupervision = documents[i - 1].reference;
    const bytes = raw(permit);
    documents.push({ reference: ref(path.join(neutralRoot, `neutral-permit-${i}.json`), bytes), raw: bytes });
  }
  return { reference: documents.at(-1)?.reference, documents, chain, replays, permits, run,
    expectedMarkers: { autoControl: marker(3), checkpointAutoControl: marker(15), savedBoundaryAutoControl: marker(20) } };
}

const inspect = (f: Json, extra: Json = {}) => typed.inspectCodexTypedBusyContinuationDto({ reference: f.reference,
  documents: f.documents, chain: f.chain, replays: f.replays, ...extra });
function repin(f: Json, index: number, mutate: (value: Json) => void) {
  const value = JSON.parse(f.documents[index].raw.toString("utf8")); mutate(value);
  for (let i = index; i < f.documents.length; i++) {
    const item = i === index ? value : JSON.parse(f.documents[i].raw.toString("utf8"));
    if (i > index) item.priorSupervision = f.documents[i - 1].reference;
    f.documents[i].raw = raw(item);
    f.documents[i].reference = ref(f.documents[i].reference.file, f.documents[i].raw);
    f.permits[i] = item;
  }
  f.reference = f.documents.at(-1).reference;
}

test("stock permit validators accept the four neutral original permit schemas", () => {
  const f = fixture();
  for (const permit of f.permits) assert.equal(stock.validateAutoSupervisionPermit(permit), permit);
});

test("typed inspector keeps v2 -> v4 -> v3 raw-byte ancestry as an untrusted candidate", async () => {
  const f = fixture(), before = f.documents.map((doc: Json) => sha(doc.raw));
  const candidate = await inspect(f);
  assert.equal(candidate.qualified, false);
  assert.equal(candidate.freshReplayEstablished, false);
  assert.equal(candidate.canonicalPathsEstablished, false);
  assert.equal(candidate.launchAuthorized, false);
  assert.deepEqual(candidate.markers, f.expectedMarkers);
  assert.deepEqual(f.documents.map((doc: Json) => sha(doc.raw)), before);
});

const markerCheck = (f: Json, candidate: Json, phase: string, previous: Json = {}, config: Json = {}) =>
  typed.validateCodexTypedBusyContinuationMarkerDto({ candidate, phase,
    previous: { supervision: phase === "startup" ? f.permits.at(-1).priorSupervision : f.reference,
      operationalContinuation: true, passedUnattended: false, ...f.expectedMarkers, ...previous },
    config: { mode: phase === "startup" ? "supervised" : "rotation", supervision: f.reference, run: f.run, task,
      epoch: phase === "startup" ? 5 : 6, ...config } });

test("startup binds the old prior ref while rotation binds the current root ref and preserves all three markers", async () => {
  const f = fixture(), candidate = await inspect(f), before = f.documents.map((doc: Json) => Buffer.from(doc.raw));
  for (const phase of ["startup", "rotation"]) {
    const checked = markerCheck(f, candidate, phase);
    assert.equal(checked.qualified, false); assert.equal(checked.launchAuthorized, false);
  }
  assert.throws(() => markerCheck(f, candidate, "startup", { supervision: f.reference }));
  assert.throws(() => markerCheck(f, candidate, "rotation", { supervision: f.permits.at(-1).priorSupervision }));
  assert.deepEqual(f.documents.map((doc: Json) => doc.raw), before);
});

test("Windows mixed slashes compare as one path without rewriting any original raw reference", async () => {
  const f = fixture();
  // Only fixture references use a slash alias. Original document bytes never
  // receive canonicalization or a republished legacy permit.
  f.reference = { ...f.reference, file: f.reference.file.replace(/\\/g, "/") };
  f.documents = f.documents.map((doc: Json) => ({ ...doc, reference: { ...doc.reference, file: doc.reference.file.replace(/\\/g, "/") } }));
  const before = f.documents.map((doc: Json) => ({ sha256: sha(doc.raw), bytes: Buffer.from(doc.raw) }));
  const candidate = await inspect(f);
  const prior = f.permits.at(-1).priorSupervision;
  const previous = { supervision: { ...prior, file: prior.file.replace(/\\/g, "/") } };
  assert.equal(markerCheck(f, candidate, "startup", previous).launchAuthorized, false);
  assert.deepEqual(f.documents.map((doc: Json) => ({ sha256: sha(doc.raw), bytes: doc.raw })), before);
});

test("the default ancestry limit is bounded and cannot be raised above 64", async () => {
  const f = fixture();
  await assert.rejects(() => inspect(f, { maxDepth: 3 }));
  await assert.rejects(() => inspect(f, { maxDepth: 65 }));
  assert.equal((await inspect(f, { maxDepth: 64 })).launchAuthorized, false);
});

function extend(f: Json, depth: number) {
  while (f.documents.length < depth) {
    const prior = f.permits.at(-1), next = { ...prior, epoch: prior.epoch + 1, priorSupervision: f.reference,
      additionalRetries: stock.autoSupervisionRetries(prior), retry: permission(f.run, f.documents.length - 1) };
    const bytes = raw(next), reference = ref(path.join(neutralRoot, `neutral-depth-${f.documents.length}.json`), bytes);
    f.permits.push(next); f.documents.push({ reference, raw: bytes }); f.reference = reference;
  }
}

test("64 raw-SHA-linked permit frames fit the bound; frame 65 is rejected without changing originals", async () => {
  const f = fixture(); extend(f, 64);
  const pins = f.documents.map((doc: Json) => sha(doc.raw)), candidate = await inspect(f);
  assert.equal(candidate.frames.length, 64); assert.equal(candidate.launchAuthorized, false);
  assert.deepEqual(f.documents.map((doc: Json) => sha(doc.raw)), pins);
  extend(f, 65); await assert.rejects(() => inspect(f));
});

function countDocumentLookups(f: Json) {
  const count = { filters: 0 };
  // A pure DTO observation, not a production readPermit/replayer injection.
  // A Proxy around the actual array keeps Array.isArray() true and lets this
  // fixture verify refusal happens BEFORE the next permit is looked up.
  f.documents = new Proxy(f.documents, { get(target, key, receiver) {
    if (key === "filter") return (...args: unknown[]) => {
      count.filters++; return Reflect.apply(Array.prototype.filter, target, args);
    };
    return Reflect.get(target, key, receiver);
  } });
  assert.equal(Array.isArray(f.documents), true); return count;
}

test("depth refusal happens before reading a fourth or sixty-fifth permit document", async () => {
  const short = fixture(), shortReads = countDocumentLookups(short);
  await assert.rejects(() => inspect(short, { maxDepth: 3 })); assert.equal(shortReads.filters, 3);
  const bounded = fixture(); extend(bounded, 64);
  const boundedReads = countDocumentLookups(bounded);
  assert.equal((await inspect(bounded)).frames.length, 64); assert.equal(boundedReads.filters, 64);
  const over = fixture(); extend(over, 65);
  const overReads = countDocumentLookups(over);
  await assert.rejects(() => inspect(over)); assert.equal(overReads.filters, 64);
});

for (const [name, mutatePrevious, config] of [
  ["absent original marker", { autoControl: undefined }, {}],
  ["extra original marker field", { autoControl: { ...marker(3), extra: true } }, {}],
  ["changed checkpoint marker", { checkpointAutoControl: marker(16) }, {}],
  ["absent saved-boundary marker", { savedBoundaryAutoControl: undefined }, {}],
  ["extra saved-boundary marker field", { savedBoundaryAutoControl: { ...marker(20), extra: true } }, {}],
  ["wrong task", {}, { task: "lw-00000000-0000-4000-8000-000000000003" }],
  ["wrong root ref hash", {}, { supervision: { file: path.join(neutralRoot, "neutral-permit-3.json"), sha256: h(995) } }],
] as const) test(`pure marker consistency rejects ${name}`, async () => {
  const f = fixture(), candidate = await inspect(f);
  assert.throws(() => markerCheck(f, candidate, "startup", mutatePrevious, config));
});

test("external qualified DTOs and pure inspector candidates never authorize marker continuation", async () => {
  const f = fixture(), candidate = await inspect(f);
  for (const phase of ["startup", "rotation"]) for (const continuation of [candidate, { ...candidate, qualified: true, freshReplayEstablished: true },
    { qualified: true, markers: f.expectedMarkers }, null]) {
    assert.throws(() => typed.assertCodexTypedBusyContinuationMarkers({ continuation, phase,
      previous: { supervision: phase === "startup" ? f.permits.at(-1).priorSupervision : f.reference, ...f.expectedMarkers },
      config: { supervision: f.reference, run: f.run, task, epoch: 5 } }));
  }
});

test("loader cannot accept an outside qualified witness or absent stock run as authority", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "neutral-typed-busy-"));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.equal(await fs.realpath(root), root);
    await fs.rm(root, { recursive: true });
  });
  const bytes = raw({ qualified: true, freshReplayEstablished: true, launchAuthorized: true });
  const file = path.join(root, "outside-qualified.json"); await fs.writeFile(file, bytes, { flag: "wx" });
  await assert.rejects(() => typed.loadCodexTypedBusyContinuation({ run: path.join(root, "absent-run"), reference: ref(file, bytes),
    qualified: true, continuation: JSON.parse(bytes.toString("utf8")), chain: [], replays: [] }));
  // This separate invocation reaches the stock loader with only the legal
  // signature. An absent run cannot be replaced by the outside JSON verdict.
  await assert.rejects(() => typed.loadCodexTypedBusyContinuation({ run: path.join(root, "absent-run"), reference: ref(file, bytes) }));
  assert.equal(sha(await fs.readFile(file)), sha(bytes));
  assert.deepEqual((await fs.readdir(root)).sort(), ["outside-qualified.json"]);
});

async function ownedMetadataRoot(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "neutral-typed-permit-"));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.equal(await fs.realpath(root), root);
    await fs.rm(root, { recursive: true });
  });
  return root;
}

test("bounded metadata reader accepts exact neutral bytes but cannot mint a continuation; changed SHA is refused", async t => {
  const root = await ownedMetadataRoot(t), f = fixture(), bytes = f.documents.at(-1).raw;
  const file = path.join(root, "neutral-permit.json"); await fs.writeFile(file, bytes, { flag: "wx" });
  const permit = await typed.readCodexTypedBusyPermitReference(ref(file, bytes));
  assert.deepEqual(permit, f.permits.at(-1)); assert.equal(sha(await fs.readFile(file)), sha(bytes));
  assert.throws(() => typed.assertCodexTypedBusyContinuationMarkers({ continuation: permit, phase: "startup" }));
  await assert.rejects(() => typed.readCodexTypedBusyPermitReference({ file, sha256: h(991) }),
    (error: unknown) => (error as { code?: string }).code === "CODEX_TYPED_BUSY_DOCUMENT_PIN");
});

test("a sparse 16MiB-plus-one neutral metadata file is rejected by its stat bound before JSON parsing", async t => {
  const root = await ownedMetadataRoot(t), file = path.join(root, "oversized-neutral.json"), handle = await fs.open(file, "wx");
  try { await handle.truncate(16 * 1024 * 1024 + 1); } finally { await handle.close(); }
  await assert.rejects(() => typed.readCodexTypedBusyPermitReference({ file, sha256: h(990) }),
    (error: unknown) => (error as { code?: string }).code === "CODEX_TYPED_BUSY_PERMIT_FILE_BOUND");
  assert.equal((await fs.stat(file)).size, 16 * 1024 * 1024 + 1);
});

test("owned junction metadata and malformed small JSON cannot become a permit", async t => {
  const root = await ownedMetadataRoot(t), target = path.join(root, "only-owned-target"), link = path.join(root, "linked-permit.json");
  await fs.mkdir(target); await fs.symlink(target, link, "junction");
  try {
    assert.equal((await fs.lstat(link)).isSymbolicLink(), true);
    await assert.rejects(() => typed.readCodexTypedBusyPermitReference({ file: link, sha256: h(989) }),
      (error: unknown) => (error as { code?: string }).code === "CODEX_TYPED_BUSY_PERMIT_FILE_BOUND");
  } finally { await fs.unlink(link); }
  const invalid = Buffer.from("{ malformed neutral metadata\n"), file = path.join(root, "malformed.json");
  await fs.writeFile(file, invalid, { flag: "wx" });
  await assert.rejects(() => typed.readCodexTypedBusyPermitReference(ref(file, invalid)));
  assert.equal(sha(await fs.readFile(file)), sha(invalid));
});

test("historical public Auto-on keeps exact POST path and successful status", async () => {
  for (const seq of [3, 20]) for (const changed of [{ method: "PUT" }, { path: "/wrong-task/auto" }, { status: 500 }]) {
    const f = fixture(); Object.assign(f.chain[seq - 1].control, changed); await assert.rejects(() => inspect(f));
  }
});

test("historical public Auto-on keeps byte-bound intent and matching release header", async () => {
  for (const seq of [3, 20]) {
    const missing = fixture(); delete missing.chain[seq - 1].evidence[missing.chain[seq - 1].control.intent];
    await assert.rejects(() => inspect(missing));
    const pathDrift = fixture(); pathDrift.chain[seq - 1].control.intent = "outside-intent.json";
    await assert.rejects(() => inspect(pathDrift));
    const header = fixture(); header.chain[seq - 1].control.releaseHeader = h(988);
    await assert.rejects(() => inspect(header));
  }
});

test("historical permit head must remain exactly its registered public Auto-on head", async () => {
  for (const key of ["records", "sha256", "runSha256"]) {
    const f = fixture(); repin(f, 2, value => { value.head[key] = key === "records" ? 21 : h(987); });
    await assert.rejects(() => inspect(f));
  }
});

const negatives: [string, (f: Json) => void][] = [
  ["changed raw SHA", f => { f.documents[1].raw = Buffer.concat([f.documents[1].raw, Buffer.from(" ")]); }],
  ["missing exact prior document", f => { f.documents.splice(1, 1); }],
  ["extra disconnected document", f => { f.documents.push({ reference: { file: path.join(neutralRoot, "extra.json"), sha256: h(999) }, raw: raw({}) }); }],
  ["duplicate same-path original document", f => { f.documents.push({ ...f.documents[1] }); }],
  ["unknown permit field", f => { repin(f, 2, value => { value.inventedAuthority = true; }); }],
  ["self-cycle by an existing file path", f => { repin(f, 2, value => { value.priorSupervision = f.documents[2].reference; }); }],
  ["epoch is not strictly increasing", f => { repin(f, 2, value => { value.epoch = 5; }); }],
  ["old complete retry set omitted", f => { repin(f, 3, value => { value.additionalRetries = []; }); }],
  ["old retry proof hash changed", f => { repin(f, 3, value => { value.additionalRetries[0].proof.sha256 = h(998); }); }],
  ["second retry repeats the old app request", f => { repin(f, 3, value => { value.retry = value.additionalRetries[0]; }); }],
  ["typed proof replay absent", f => { f.replays.splice(0, 1); }],
  ["extra disconnected qualified replay", f => { f.replays.push({ ...f.replays[0], reference: { file: path.join(f.run, "checkpoints", "extra", "proof.json"), sha256: h(994) } }); }],
  ["typed proof raw reference differs", f => { f.replays[1].reference = { ...f.replays[1].reference, sha256: h(997) }; }],
  ["typed proof task differs", f => { f.replays[1].proof.taskId = "lw-00000000-0000-4000-8000-000000000003"; }],
  ["typed proof before budget changed", f => { f.replays[1].proof.beforeBudget = { ...f.replays[1].proof.beforeBudget, requestLimit: 37 }; }],
  ["typed proof after head changed", f => { f.replays[1].proof.afterHead = { ...f.replays[1].proof.afterHead, sha256: h(996) }; }],
  ["external qualified replay without byte-bound proof", f => { delete f.replays[1].recordRaw; }],
  ["typed proof not registered", f => { f.chain[18] = { ...f.chain[18], action: "unregistered-neutral" }; }],
  ["original Auto-on missing", f => { f.chain[2] = { ...f.chain[2], control: undefined }; }],
  ["checkpoint Auto-on changed", f => { f.chain[14].control.accepted = false; }],
  ["saved-boundary Auto-on changed", f => { f.chain[19].control.body.enabled = false; }],
  ["v4 prior checkpoint marker drift", f => { repin(f, 2, value => { value.priorCheckpointAutoOn.seq = 16; }); }],
];
for (const [name, mutate] of negatives) test(`typed ancestry rejects ${name}`, async () => {
  const f = fixture(); mutate(f); await assert.rejects(() => inspect(f));
});
