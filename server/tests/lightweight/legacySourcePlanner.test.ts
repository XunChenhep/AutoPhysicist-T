import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createLinkedRun, previewOf, LinkReadFailure, ownConsumption, planLinkedRun } from "../../src/lightweight/linkedRun.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { INHERITANCE_RECORD_PATH, inheritedDeliveryPath, validatedStoredOrigin, type NewRunConfig } from "../../src/lightweight/linkedRunRecords.js";
import { collectLocalFacts, localConclusionMarkdown } from "../../src/lightweight/localConclusion.js";
import { finalReportDeliveryOf } from "../../src/lightweight/localConclusionIndex.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore, InheritedReadOnlyError, StorageIoError } from "../../src/lightweight/store.js";
import { LegacyTaskReader, LegacyReadIoError, legacyCanonical, legacySha256 } from "../../src/lightweight/legacy/taskReader.js";
import { createLegacyLinkedRun, legacyProgramStrings, planLegacySource, reconstructLegacyArtifact } from "../../src/lightweight/legacy/sourcePlanner.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";

const REPO = fileURLToPath(new URL("../../../", import.meta.url)), WORK = path.join(REPO, ".codex-tmp", "m14-reader-20261004");
const LEGACY_REPO = process.env.AP_LW_LEGACY_FIXTURE_REPOSITORY ?? REPO;
assert.ok(path.isAbsolute(LEGACY_REPO), "Legacy engineering fixture repository must be absolute.");
const NOW = "2026-10-04T00:00:00.000Z", ID = "v4-planner-fixture", PROMPT = "OLD_PROMPT_CONTENT_MUST_NOT_BE_INHERITED";
const newRun: NewRunConfig = { modelId: null, requestLimit: null, roundCap: 2, writingReserveRequests: null, stopAfterStageId: null, auto: false, costLimit: null, timeLimitMs: null };
async function fixture(label: string): Promise<string> { await fs.mkdir(WORK, { recursive: true }); return fs.mkdtemp(path.join(WORK, `${label}-`)); }
async function put(root: string, relative: string, value: unknown): Promise<void> { const target = path.join(root, ...relative.split("/")); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, typeof value === "string" ? value : JSON.stringify(value)); }
async function source(status = "in_progress", badSha = false, programContent?: Record<string, unknown>) {
  const root = await fixture("source-plan");
  const sourceBytes = Buffer.from("historical source bytes"), contents = [
    { kind: "source_seed", content: { files: [{ fileName: "source.tex", contentBase64: sourceBytes.toString("base64"), rawSha256: legacySha256(sourceBytes) }] } },
    { kind: "reference_intake", content: { body: "large historical text\n".repeat(5000), entries: Array.from({ length: 200 }, (_, n) => ({ n, body: "entry".repeat(100) })) } },
    { kind: "external_evidence", content: { record: { text: "historical evidence text", accessLevel: "abstract" } } },
    { kind: "programming_plan", content: programContent ?? { code: "print('historical code')" } },
    { kind: "full_text_reading_note", content: { notes: ["historical note"] } },
  ];
  let previous: string | null = null;
  const slots = [], artifacts = [];
  for (const [index, item] of contents.entries()) {
    const bytes = Buffer.from(JSON.stringify(item.content)), sha256 = legacySha256(bytes), blob = { schemaVersion: "v4-blob-ref-v1", sha256, byteLength: bytes.length };
    await put(root, `blobs/${ID}/${sha256}.blob`, bytes.toString());
    const claim = JSON.stringify({ schemaVersion: "v4-blob-quota-v1", sessionId: ID, index, previousSha256: previous, blob }); previous = legacySha256(claim);
    await put(root, `blobs/${ID}/claim-${index}.json`, claim);
    slots.push({ kind: "artifact_content", index, blob });
    artifacts.push({ id: `reference_intake:${item.kind}`, stageId: "reference_intake", kind: item.kind, author: "stored author", content: { __v4BlobSlot: index }, sha256: badSha && index === 1 ? "0".repeat(64) : legacySha256(legacyCanonical(item.content)) });
  }
  const response = "Historical rejected raw answer.", responseBytes = Buffer.from(JSON.stringify(response));
  const responseRef = { schemaVersion: "v4-blob-ref-v1", sha256: legacySha256(responseBytes), byteLength: responseBytes.length };
  const inputBytes = Buffer.from(JSON.stringify({ text: PROMPT })), inputRef = { schemaVersion: "v4-blob-ref-v1", sha256: legacySha256(inputBytes), byteLength: inputBytes.length };
  for (const [number, ref, bytes] of [[5, responseRef, responseBytes], [6, inputRef, inputBytes]] as const) {
    await put(root, `blobs/${ID}/${ref.sha256}.blob`, bytes.toString());
    const claim = JSON.stringify({ schemaVersion: "v4-blob-quota-v1", sessionId: ID, index: number, previousSha256: previous, blob: ref }); previous = legacySha256(claim);
    await put(root, `blobs/${ID}/claim-${number}.json`, claim);
  }
  slots.push({ kind: "attempt_response", index: 0, blob: responseRef }, { kind: "attempt_prepared_input", index: 0, blob: inputRef });
  const session = { id: ID, revision: 0, engine: "historical-test", workflowVersion: "stored", totalRequests: 1, stages: { reference_intake: { status, reason: "verbatim old reason" } }, artifacts,
    attempts: [{ id: "historical-attempt", stageId: "reference_intake", kind: "answer", status: "rejected", author: "stored model", response: "v4-blob-slot:5", preparedInput: { __v4BlobSlot: 6 } }],
    __v4CompactStorage: { schemaVersion: "v4-compact-session-wire-v1", slots } };
  await put(root, `sessions/${ID}/revision-0.json`, { schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: ID, revision: 0, previousSha256: null, payloadSha256: legacySha256(JSON.stringify(session)), session });
  const project = { schemaVersion: "v4-workspace-project-v1", id: ID, revision: 0, messages: [{ content: "Original historical instructions." }] };
  await put(root, `projects/records/${ID}/revision-0.json`, { project, previous: null, sha256: legacySha256(JSON.stringify({ project, previous: null })) });
  return { root, reader: new LegacyTaskReader([{ key: "copy", path: root }]), contents };
}

test("M14b old unaccepted/in-progress boundary exports exact bytes, externalizes >64KiB fields and reconstructs canonical SHA; old prompts are paths only", async () => {
  const old = await source(), plan = await planLegacySource(old.reader, { rootKey: "copy", sessionId: ID, revision: 0, boundaryStageId: "reference_intake" }, { now: NOW, newRun });
  assert.equal(plan.plan.origin.machine, null);
  assert.equal(plan.plan.origin.position, null);
  assert.equal(plan.plan.inheritedStages[0].incomplete, true);
  assert.ok(plan.plan.inheritedStages[0].localNotes.some(item => item.text.includes("verbatim old reason") && item.text.includes("not separately recorded")));
  assert.equal(plan.plan.consumption.origin.inputTokens, null);
  assert.equal(plan.plan.consumption.cumulative.outputTokens, null);
  assert.equal(plan.plan.consumption.origin.historicalUsageUnknown, true);
  assert.ok(plan.plan.legacy?.promptPaths.length);
  assert.ok(plan.plan.files.some(file => file.rewriteContent));
  assert.ok(plan.plan.registeredFiles.some(file => file.rewriteContent));
  for (const fact of plan.plan.legacy!.artifacts) {
    const saved = JSON.parse((await plan.readBytes(fact.path)).toString()), reconstructed = await reconstructLegacyArtifact(saved, fact.externalFields, target => plan.readBytes(target));
    assert.equal(legacySha256(legacyCanonical(reconstructed)), fact.recordedCanonicalSha256);
    if (fact.storagePath) assert.deepEqual(Buffer.from(JSON.stringify(reconstructed)), await old.reader.readStorageFile("copy", fact.storagePath));
  }
  for (const file of plan.plan.files) assert.ok(!(await plan.readBytes(file.originPath)).includes(Buffer.from(PROMPT)), file.target);
  for (const prefix of ["source", "evidence", "notes", "programs", "raw"]) assert.ok(plan.plan.files.some(file => file.target.startsWith(`inherited/${prefix}/`)), prefix);
});

test("M14b legacy creation shares atomic writer: waiting_user, Auto off, original instructions preserved, inherited protected and a bad canonical SHA is visible", async () => {
  const old = await source("failed", true), planned = await planLegacySource(old.reader, { rootKey: "copy", sessionId: ID, revision: 0, boundaryStageId: "reference_intake" }, { now: NOW, newRun });
  const tasksRoot = await fixture("legacy-created"), answer = await createLegacyLinkedRun(planned, { tasksRoot, clock: () => new Date(NOW) });
  assert.ok(!("problems" in answer));
  if ("problems" in answer) return;
  const store = new FileRunStore(path.join(tasksRoot, answer.taskId));
  assert.equal((await store.readJson<{ auto: boolean }>("control.json")).auto, false);
  assert.equal((await store.readJson<{ machine: { kind: string } }>("run/state.json")).machine.kind, "waiting_user");
  assert.ok((await store.readText("run/user-goal.md")).includes("Original historical instructions."));
  assert.ok(answer.record.limits.some(limit => limit.kind === "sha_mismatch"));
  const inheritedText = await store.readText("inherited/INHERITANCE.md");
  assert.match(inheritedText, /unknown input and unknown output tokens/);
  assert.match(inheritedText, /Historical judgement, to be re-checked/);
  assert.ok(!inheritedText.includes(PROMPT));
  assert.deepEqual((await store.readJson<{ legacyAncestors: unknown }>("inherited/lineage.json")).legacyAncestors, planned.plan.legacy?.lineage);
  await assert.rejects(store.writeText("inherited/changed.txt", "forbidden"), InheritedReadOnlyError);
  assert.equal(await store.exists("calls"), false);
  const failing = { ...planned, async readBytes(): Promise<Buffer> { throw Object.assign(new Error("injected origin I/O"), { code: "EIO" }); } };
  const failedRoot = await fixture("legacy-io-failure");
  await assert.rejects(createLegacyLinkedRun(failing, { tasksRoot: failedRoot }), LinkReadFailure);
  assert.deepEqual(await fs.readdir(failedRoot), []);
  const brokenReader = new LegacyTaskReader([{ key: "copy", path: old.root }], { beforeRead: () => { throw Object.assign(new Error("injected read I/O"), { code: "EIO" }); } });
  await assert.rejects(planLegacySource(brokenReader, { rootKey: "copy", sessionId: ID, revision: 0, boundaryStageId: "reference_intake" }, { now: NOW, newRun }), LegacyReadIoError);
});

test("M14 X05 all historical reservation/counters keep sent requests unknown, preserve the scalar and never infer dispatch from saved attempts", async t => {
  for (const value of [undefined, null, -1, 0.5, "7", Number.MAX_SAFE_INTEGER + 1, 0, 7]) await t.test(`stored totalRequests ${value === undefined ? "absent" : JSON.stringify(value)}`, async () => {
    const old = await source(), relative = `sessions/${ID}/revision-0.json`, envelope = JSON.parse(await fs.readFile(path.join(old.root, ...relative.split("/")), "utf8"));
    if (value === undefined) delete envelope.session.totalRequests; else envelope.session.totalRequests = value;
    envelope.payloadSha256 = legacySha256(JSON.stringify(envelope.session));
    await put(old.root, relative, envelope);
    const original = await fs.readFile(path.join(old.root, ...relative.split("/")));
    const planned = await planLegacySource(old.reader, { rootKey: "copy", sessionId: ID, revision: 0, boundaryStageId: "reference_intake" }, { now: NOW, newRun: { ...newRun, requestLimit: 20 } });
    for (const figures of [planned.plan.consumption.origin, planned.plan.consumption.cumulative]) {
      assert.equal(figures.requestsSent, null);
      assert.equal(figures.callsWithoutUsage, null);
      assert.equal(figures.callRecords, 1, "only the saved attempt is a call record, regardless of sent count");
      assert.ok(figures.unknown?.requests?.length);
      assert.match(figures.unknown!.requests![0], /stored reservation\/counter, not proof of dispatch/);
      assert.match(figures.unknown!.requests![0], /Saved attempts count only saved call records, not requests sent/);
    }
    assert.equal(Object.hasOwn(planned.plan.legacy!, "recordedTotalRequests"), value !== undefined);
    if (value !== undefined) assert.equal(planned.plan.legacy!.recordedTotalRequests, value);
    assert.ok(planned.plan.limits.some(item => item.path?.endsWith("#totalRequests") && item.kind === "origin_state"));
    const raw = await old.reader.read("copy", ID, 0);
    assert.equal(Object.hasOwn(raw!.session!, "totalRequests"), value !== undefined);
    assert.equal(raw!.session!.totalRequests, value);
    const tasksRoot = await fixture("request-count-created"), created = await createLegacyLinkedRun(planned, { tasksRoot });
    assert.ok(!("problems" in created));
    if ("problems" in created) return;
    const store = new FileRunStore(path.join(tasksRoot, created.taskId)), list = await store.readText("inherited/INHERITANCE.md");
    assert.equal((await ownConsumption(store)).requestsSent, 0, "the new lightweight run has made zero actual calls, known from its own records");
    assert.match(list, /requests sent unknown/);
    assert.ok(!list.includes("0 requests sent") && !list.includes("1 request sent"));
    assert.match(list, /number of sent calls without reported usage is unknown/);
    if (value !== undefined) assert.ok(list.includes(`reservation/counter (not proof of requests sent): ${JSON.stringify(value)}`));
    assert.deepEqual(await fs.readFile(path.join(old.root, ...relative.split("/"))), original);
    if (value === undefined) {
      const provider = new ScriptedProvider(() => ({ text: "M14 X05 synthetic follow-up delivery; no scientific claim.\n", finishReason: "stop" }));
      const engine = await LightweightEngine.open(store.root, { provider });
      const advanced = await engine.advance();
      assert.equal(advanced.rejection, undefined);
      assert.notEqual(advanced.view.machine.kind, "technical_pause", JSON.stringify(advanced.view.machine));
      assert.equal(provider.count, 1);
      assert.equal((await ownConsumption(store)).requestsSent, 1, "known own usage never inherits an unknown ancestor count");
      const next = await planLinkedRun(store.root, { boundaryStageId: "source_resolution_digest" }, { now: NOW, tasksRoot });
      assert.ok("plan" in next);
      if (!("plan" in next)) return;
      assert.equal(next.plan.consumption.origin.requestsSent, 1);
      assert.equal(next.plan.consumption.originInherited?.requestsSent, null);
      assert.equal(next.plan.consumption.cumulative.requestsSent, null);
      assert.equal(next.plan.consumption.cumulative.callsWithoutUsage, null);
      assert.ok(next.plan.consumption.cumulative.unknown?.requests?.length);
      assert.equal(next.plan.consumption.cumulative.callRecords, 2);
      assert.equal(next.plan.newRun.requestLimit, 19, "the inherited unknown display account is not charged to the new budget again");
      assert.ok(!(next.plan.newRun.budgetNotes ?? []).some(note => note.includes("request budget is 0")));
    }
  });
});

test("M14 first request preview/create sends original historical body, files and presentation through the real engine without a fabricated delivery or limitation exit", async () => {
  const old = await source("failed"), wirePath = path.join(old.root, "sessions", ID, "revision-0.json"), original = await fs.readFile(wirePath);
  const digest = legacySha256(legacyCanonical(old.contents[1].content));
  const presentation = `presentations/${ID}/reference_intake/${digest}/fixture-renderer/fixture-attempt`;
  // Stored fixture bytes only: no PDF compiler runs and this is not a claim of a valid rendered PDF.
  await put(old.root, `${presentation}/report.pdf`, "%PDF-1.4\nHISTORICAL PRESENTATION FIXTURE BYTES\n");
  const planned = await planLegacySource(old.reader, { rootKey: "copy", sessionId: ID, revision: 0, boundaryStageId: "reference_intake" }, { now: NOW, newRun });
  const preview = previewOf(planned.plan);
  assert.equal(preview.legacy!.wireSha256, planned.plan.legacy!.wireSha256);
  assert.equal(preview.inheritedStages[0].paths.delivery, null);
  const tasksRoot = await fixture("first-request-created"), created = await createLegacyLinkedRun(planned, { tasksRoot });
  assert.ok(!("problems" in created)); if ("problems" in created) return;
  const store = new FileRunStore(path.join(tasksRoot, created.taskId)), inheritedBefore = await store.readBytes(INHERITANCE_RECORD_PATH);
  const provider = new ScriptedProvider(), engine = await LightweightEngine.open(store.root, { provider });
  const advanced = await engine.advance();
  assert.equal(advanced.rejection, undefined);
  assert.notEqual(advanced.view.machine.kind, "technical_pause", JSON.stringify(advanced.view.machine));
  assert.equal(provider.count, 1);
  const request = provider.requests[0], stage = created.record.inheritedStages[0];
  assert.equal(request.stageId, "source_resolution_digest");
  const inventory = await store.readJson<InputInventory>(callPaths(request.callId).inputs);
  const body = inventory.entries.find(entry => entry.path === stage.paths.body)!;
  assert.equal(body.delivery, "provided"); assert.equal(body.level, 2);
  assert.equal(body.sha256, legacySha256(await store.readBytes(stage.paths.body!)));
  assert.ok(request.requestText.includes("historical note"));
  for (const relative of [...stage.paths.files, stage.paths.presentation!]) {
    assert.ok(inventory.entries.some(entry => entry.path === relative), relative);
    assert.ok(request.requestText.includes(relative), relative);
  }
  assert.match(request.requestText, /Historical judgement, to be re-checked/);
  assert.ok(!request.requestText.includes(PROMPT));
  assert.equal(await store.exists(inheritedDeliveryPath("reference_intake")), false);
  assert.deepEqual(await store.readBytes(INHERITANCE_RECORD_PATH), inheritedBefore);
  assert.deepEqual(await fs.readFile(wirePath), original);
});

test("M14 first request explicitly lists absent historical bodies/materials but preserves EIO and corrupt/unsafe inheritance failures", async t => {
  for (const fault of ["no_body", "absent_body", "old_direct_no_marker", "existing_eio", "corrupt_metadata", "unsafe_metadata", "invalid_paths", "not_legacy", "null_marker", "bad_marker_sha", "mismatched_marker", "wrong_marker_stage"] as const) await t.test(fault, async () => {
    const old = await source();
    if (fault === "no_body") {
      const relative = `sessions/${ID}/revision-0.json`, envelope = JSON.parse(await fs.readFile(path.join(old.root, ...relative.split("/")), "utf8"));
      envelope.session.artifacts = [];
      envelope.payloadSha256 = legacySha256(JSON.stringify(envelope.session));
      await put(old.root, relative, envelope);
    }
    const original = await fs.readFile(path.join(old.root, "sessions", ID, "revision-0.json"));
    const planned = await planLegacySource(old.reader, { rootKey: "copy", sessionId: ID, revision: 0, boundaryStageId: "reference_intake" }, { now: NOW, newRun });
    const tasksRoot = await fixture(`first-request-${fault}`), created = await createLegacyLinkedRun(planned, { tasksRoot });
    assert.ok(!("problems" in created)); if ("problems" in created) return;
    const provider = new ScriptedProvider(), engine = await LightweightEngine.open(path.join(tasksRoot, created.taskId), { provider });
    const readBytes = engine.store.readBytes.bind(engine.store), readText = engine.store.readText.bind(engine.store), bodyPath = created.record.inheritedStages[0].paths.body;
    engine.store.readBytes = async relative => {
      if (relative === bodyPath && (fault === "absent_body" || fault === "existing_eio"))
        throw new StorageIoError("read", relative, Object.assign(new Error(`injected ${fault}`), { code: fault === "absent_body" ? "ENOENT" : "EIO" }));
      if (relative === INHERITANCE_RECORD_PATH) {
        if (fault === "corrupt_metadata") return Buffer.from("{ not json");
        if (["unsafe_metadata", "invalid_paths", "not_legacy", "old_direct_no_marker", "null_marker", "bad_marker_sha", "mismatched_marker", "wrong_marker_stage"].includes(fault)) {
          const record = JSON.parse((await readBytes(relative)).toString());
          if (fault === "unsafe_metadata") record.inheritedStages[0].paths.body = "inherited/../run/user-goal.md";
          if (fault === "invalid_paths") record.inheritedStages[0].paths.files = "not an array";
          if (fault === "not_legacy") { delete record.legacy; delete record.inheritedStages[0].storageOrigin; }
          if (fault === "old_direct_no_marker") delete record.inheritedStages[0].storageOrigin;
          if (fault === "null_marker") record.inheritedStages[0].storageOrigin = null;
          if (fault === "bad_marker_sha") record.inheritedStages[0].storageOrigin.wireSha256 = "not a digest";
          if (fault === "mismatched_marker") record.inheritedStages[0].storageOrigin.wireSha256 = "f".repeat(64);
          if (fault === "wrong_marker_stage") record.inheritedStages[0].storageOrigin.stageId = "source_resolution_digest";
          return Buffer.from(JSON.stringify(record));
        }
      }
      return readBytes(relative);
    };
    // JSON readers use readText, not readBytes; inject the same stored-record fault at that
    // real boundary as well. No old-root or inherited fixture bytes are mutated by the hook.
    engine.store.readText = async relative => relative === INHERITANCE_RECORD_PATH ? (await engine.store.readBytes(relative)).toString() : readText(relative);
    const advanced = await engine.advance();
    if (fault === "no_body" || fault === "absent_body" || fault === "old_direct_no_marker") {
      assert.notEqual(advanced.view.machine.kind, "technical_pause", JSON.stringify(advanced.view.machine));
      assert.equal(provider.count, 1);
      const inventory = await engine.store.readJson<InputInventory>(callPaths(provider.requests[0].callId).inputs);
      const path = bodyPath ?? `${INHERITANCE_RECORD_PATH}#inheritedStages/0/paths/body`;
      assert.ok(inventory.entries.some(entry => entry.path === path && (fault === "old_direct_no_marker" ? entry.delivery === "provided" : entry.delivery === "missing" && entry.sha256 === null)), JSON.stringify(inventory.entries));
      assert.ok(provider.requests[0].requestText.includes(path));
      if (fault !== "old_direct_no_marker") assert.match(provider.requests[0].requestText, /not (?:available|provided)|could not be read|not recorded/i);
      assert.equal(await engine.store.exists(inheritedDeliveryPath("reference_intake")), false);
    } else {
      assert.equal(provider.count, 0, "real I/O failure or corrupt metadata is not swallowed by the storage-only branch");
      assert.equal(advanced.view.machine.kind, "technical_pause");
      if (advanced.view.machine.kind === "technical_pause") {
        assert.equal(advanced.view.machine.cause, "storage_io");
        if (fault === "existing_eio") assert.ok(advanced.view.machine.detail.includes("injected existing_eio"));
        if (fault === "not_legacy") assert.ok(advanced.view.machine.detail.includes("delivery.json"), "the ordinary lightweight branch remains unchanged");
      }
    }
    assert.deepEqual(await fs.readFile(path.join(old.root, "sessions", ID, "revision-0.json")), original);
  });
});

test("M14 storage-only history reaches actual Final Report: local facts retain original paths and program summaries say unknown, never fabricated missing delivery or zero historical requests", async () => {
  const old = await source("failed"), original = await fs.readFile(path.join(old.root, "sessions", ID, "revision-0.json"));
  const planned = await planLegacySource(old.reader, { rootKey: "copy", sessionId: ID, revision: 0, boundaryStageId: "reference_intake" }, { now: NOW, newRun });
  const tasksRoot = await fixture("historical-final-facts"), created = await createLegacyLinkedRun(planned, { tasksRoot });
  assert.ok(!("problems" in created)); if ("problems" in created) return;
  const store = new FileRunStore(path.join(tasksRoot, created.taskId)), provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(store.root, { provider, recordsSummary: generateRecordsSummary });
  await engine.setAuto(true);
  const completed = await engine.runAuto(80);
  assert.equal(completed.view.machine.kind, "flow_complete", JSON.stringify(completed.view.machine));
  assert.equal(provider.count, 24, "the 24 new stages were advanced by the engine, not constructed upstream");
  const frDelivery = finalReportDeliveryOf(await store.readJson(`${stageDirectory("final_report")}/delivery.json`), false)!;
  const gate = { state: await store.readState(), frDelivery }, facts = await collectLocalFacts(store, gate, { now: NOW });
  const inherited = facts.stages[0], stage = created.record.inheritedStages[0];
  assert.equal(inherited.unreadable, null); assert.deepEqual(inherited.missing, []);
  assert.equal(inherited.toolRounds, null, "no exported lightweight tool-round records cannot establish zero historical rounds");
  assert.equal(inherited.bodyPath, stage.paths.body);
  for (const relative of stage.paths.files) assert.ok(inherited.files.some(file => file.path === relative), relative);
  assert.ok(inherited.localNotes.some(note => note.kind === "historical_reason"));
  assert.ok(!facts.unreadable.some(item => item.includes(inheritedDeliveryPath("reference_intake"))), JSON.stringify(facts.unreadable));
  const local = localConclusionMarkdown(facts, { n: 1, earlier: [] });
  assert.ok(local.includes(stage.paths.body!));
  assert.ok(local.split("\n").some(line => line.includes("(inherited)") && line.includes("not recorded")));
  assert.ok(local.includes("as its stored historical record names it; stored in"));
  const frRequest = provider.requests.at(-1)!;
  const summary = await store.readText(`${callPaths(frRequest.callId).dir}/records-summary.md`);
  assert.match(summary, /counts are unknown, not zero/);
  assert.doesNotMatch(summary, /inherited call records.*hold no program request/);
  for (const relative of stage.paths.files.filter(relative => /inherited\/(?:raw|programs)\//.test(relative))) assert.ok(summary.includes(relative), relative);
  assert.ok(frRequest.requestText.includes("counts are unknown, not zero"));
  const failedRead = new FileRunStore(store.root), fileSize = failedRead.fileSize.bind(failedRead), bodyPath = stage.paths.body!;
  failedRead.fileSize = async relative => { if (relative === bodyPath) throw new StorageIoError("read", relative, Object.assign(new Error("injected historical metadata EIO"), { code: "EIO" })); return fileSize(relative); };
  const unavailable = await collectLocalFacts(failedRead, gate, { now: NOW });
  assert.ok(unavailable.stages[0].unreadable?.includes("injected historical metadata EIO"));
  assert.ok(unavailable.unreadable.some(detail => detail.includes(bodyPath)));
  const originalReadText = failedRead.readText.bind(failedRead);
  failedRead.readText = async relative => {
    if (relative !== INHERITANCE_RECORD_PATH) return originalReadText(relative);
    const record = JSON.parse(await originalReadText(relative)); record.inheritedStages[0].paths.files = "damaged path metadata";
    return JSON.stringify(record);
  };
  const corrupt = await collectLocalFacts(failedRead, gate, { now: NOW });
  assert.ok(corrupt.stages[0].unreadable?.includes("Historical material paths are not a usable stored record"));
  // An actual missing exported file is a real read/lookup failure in a summary, rather than a
  // nonexistent lightweight delivery. Only this new test task is altered, then restored exactly.
  const target = path.join(store.root, ...bodyPath.split("/")), held = `${target}.fixture-held`;
  assert.ok(path.resolve(target).startsWith(path.resolve(WORK) + path.sep));
  await fs.rename(target, held);
  try {
    const missingSummary = await generateRecordsSummary({ root: store.root, callId: frRequest.callId, stageId: "final_report", now: NOW });
    assert.ok(missingSummary.includes("## Records that could not be read"));
    assert.ok(missingSummary.includes(bodyPath));
    assert.ok(!missingSummary.includes(inheritedDeliveryPath("reference_intake")));
    assert.match(missingSummary, /counts are unknown, not zero/);
  } finally { await fs.rename(held, target); }
  assert.equal(await store.exists(inheritedDeliveryPath("reference_intake")), false);
  assert.deepEqual(await fs.readFile(path.join(old.root, "sessions", ID, "revision-0.json")), original);
});

test("M14 narrow storage-only branches leave ordinary lightweight inherited delivery, program counts and Final Report facts known", async () => {
  const tasksRoot = await fixture("ordinary-linked-regression"), origin = await LightweightEngine.createTask(tasksRoot);
  const initial = await LightweightEngine.open(origin, { provider: new ScriptedProvider() });
  assert.notEqual((await initial.advance()).view.machine.kind, "technical_pause");
  const created = await createLinkedRun(origin, { boundaryStageId: "reference_intake" }, { tasksRoot });
  assert.ok(!("problems" in created)); if ("problems" in created) return;
  assert.equal(created.record.legacy, undefined);
  const store = new FileRunStore(path.join(tasksRoot, created.taskId)), provider = new ScriptedProvider();
  assert.equal(await store.exists(inheritedDeliveryPath("reference_intake")), true);
  const engine = await LightweightEngine.open(store.root, { provider, recordsSummary: generateRecordsSummary });
  await engine.setAuto(true);
  assert.equal((await engine.runAuto(80)).view.machine.kind, "flow_complete");
  assert.equal(provider.count, 24);
  const frDelivery = finalReportDeliveryOf(await store.readJson(`${stageDirectory("final_report")}/delivery.json`), false)!;
  const facts = await collectLocalFacts(store, { state: await store.readState(), frDelivery }, { now: NOW });
  assert.equal(facts.stages[0].unreadable, null);
  assert.equal(facts.stages[0].toolRounds, 0, "the actual lightweight delivery recorded no tool rounds");
  const summary = await store.readText(`${callPaths(provider.requests.at(-1)!.callId).dir}/records-summary.md`);
  assert.match(summary, /The inherited call records .* hold no program request of the model/);
  assert.doesNotMatch(summary, /storage-only history|counts are unknown, not zero/);
});

test("M14 storageOrigin propagates unchanged across three real LW generations while same-writer paths carry exact original body/source/program/raw/presentation bytes", async () => {
  const old = await source("failed", true), wirePath = path.join(old.root, "sessions", ID, "revision-0.json"), originalWire = await fs.readFile(wirePath);
  const digest = legacySha256(legacyCanonical(old.contents[0].content));
  await put(old.root, `presentations/${ID}/reference_intake/${digest}/fixture-renderer/fixture-attempt/report.pdf`, "%PDF-1.4\nSTORED HISTORICAL PRESENTATION FIXTURE\n");
  const planned = await planLegacySource(old.reader, { rootKey: "copy", sessionId: ID, revision: 0, boundaryStageId: "reference_intake" }, { now: NOW, newRun: { ...newRun, requestLimit: 20 } });
  assert.ok(planned.plan.limits.some(limit => limit.kind === "sha_mismatch"), "a bad original canonical claim is a limitation, never an execution/science gate");
  const tasksRoot = await fixture("three-storage-generations"), first = await createLegacyLinkedRun(planned, { tasksRoot });
  assert.ok(!("problems" in first)); if ("problems" in first) return;
  const pins = first.record.inheritedStages[0].storageOrigin!, firstStore = new FileRunStore(path.join(tasksRoot, first.taskId));
  assert.equal(pins.sessionId, ID); assert.equal(pins.wireSha256, planned.plan.legacy!.wireSha256);
  const originals = new Map<string, Buffer>();
  for (const relative of [first.record.inheritedStages[0].paths.body!, ...first.record.inheritedStages[0].paths.files, first.record.inheritedStages[0].paths.presentation!,
    ...first.record.registeredFiles!.map(file => file.path)]) originals.set(relative, await firstStore.readBytes(relative));
  let current = first, store = firstStore;
  for (const generation of [1, 2, 3]) {
    const inheritedBefore = await store.readBytes(INHERITANCE_RECORD_PATH), provider = new ScriptedProvider();
    // Request-material override only: no upstream state, scientific delivery, execution, reading
    // or receipt is constructed. Explicitly asking for the original history tests full byte access.
    const nextStage = LIGHTWEIGHT_STAGES[generation].id;
    const engine = await LightweightEngine.open(store.root, { provider, materials: { [nextStage]: { level2: [{ stage: "reference_intake", parts: ["body", "files"] }, { sources: "task" }] } } });
    const advanced = await engine.advance();
    assert.notEqual(advanced.view.machine.kind, "technical_pause", JSON.stringify(advanced.view.machine)); assert.equal(provider.count, 1);
    const request = provider.requests[0], inventory = await store.readJson<InputInventory>(callPaths(request.callId).inputs), history = current.record.inheritedStages[0];
    assert.equal(request.stageId, nextStage); assert.deepEqual(history.storageOrigin, pins);
    for (const relative of [history.paths.body!, ...history.paths.files, history.paths.presentation!]) {
      assert.equal(await store.exists(relative), true, relative);
      assert.ok(inventory.entries.some(entry => entry.path === relative && entry.delivery !== "missing"), relative);
      assert.ok(request.requestText.includes(relative), relative);
    }
    for (const prefix of ["source", "programs", "raw"]) {
      const paths = [...history.paths.files, ...current.record.registeredFiles!.map(file => file.path)].filter(relative => relative.includes(`/${prefix}/`));
      assert.ok(paths.length, prefix);
      for (const relative of paths) { assert.equal(await store.exists(relative), true); assert.ok(request.requestText.includes(relative), relative); }
    }
    assert.equal(await store.exists(inheritedDeliveryPath("reference_intake")), false);
    assert.deepEqual(await store.readBytes(INHERITANCE_RECORD_PATH), inheritedBefore);
    assert.equal((await ownConsumption(store)).requestsSent, 1);
    const summary = await generateRecordsSummary({ root: store.root, callId: request.callId, stageId: nextStage, now: NOW });
    assert.match(summary, /counts are unknown, not zero/);
    assert.ok(summary.includes(pins.wireSha256));
    for (const relative of history.paths.files.filter(relative => relative.includes("/raw/") || relative.includes("/programs/"))) assert.ok(summary.includes(relative), relative);
    if (generation === 3) break;
    const next = await planLinkedRun(store.root, { boundaryStageId: nextStage }, { now: NOW, tasksRoot });
    assert.ok("plan" in next); if (!("plan" in next)) return;
    assert.equal(next.plan.origin.taskId, current.taskId, "the immediate source is a real LW task, not the old identity");
    assert.equal(next.plan.legacy, undefined);
    assert.equal(next.plan.consumption.origin.requestsSent, 1);
    assert.equal(next.plan.consumption.cumulative.requestsSent, null);
    assert.equal(next.plan.newRun.requestLimit, 20 - generation);
    const nextHistory = next.plan.inheritedStages[0];
    assert.deepEqual(nextHistory.storageOrigin, pins);
    const map = new Map(next.plan.files.map(file => [file.originPath, file.target]));
    for (const relative of [history.paths.body!, ...history.paths.files, history.paths.presentation!]) assert.ok(map.has(relative), relative);
    assert.equal(nextHistory.paths.body, map.get(history.paths.body!));
    assert.deepEqual(nextHistory.paths.files, history.paths.files.map(relative => map.get(relative)));
    assert.equal(nextHistory.paths.presentation, map.get(history.paths.presentation!));
    const nextCreated = await createLinkedRun(store.root, { boundaryStageId: nextStage }, { tasksRoot });
    assert.ok(!("problems" in nextCreated)); if ("problems" in nextCreated) return;
    const childStore = new FileRunStore(path.join(tasksRoot, nextCreated.taskId)), moved = new Map<string, Buffer>();
    for (const [relative, bytes] of originals) {
      const target = map.get(relative)!;
      assert.ok(target, relative); assert.deepEqual(await childStore.readBytes(target), bytes, target); moved.set(target, bytes);
    }
    originals.clear(); for (const [relative, bytes] of moved) originals.set(relative, bytes);
    assert.match(await childStore.readText("inherited/INHERITANCE.md"), /Saved historically in/);
    assert.equal(nextCreated.record.origin.taskId, current.taskId);
    current = nextCreated; store = childStore;
  }
  assert.deepEqual(await fs.readFile(wirePath), originalWire);
  assert.equal(validatedStoredOrigin(current.record, current.record.inheritedStages[0])!.wireSha256, pins.wireSha256);
});

test("M14 old direct storage exports without stage markers stay readable and their next LW writer pins only the explicitly recorded source", async () => {
  const old = await source(), tasksRoot = await fixture("old-direct-storage-origin");
  const sourcePlan = await planLegacySource(old.reader, { rootKey: "copy", sessionId: ID, revision: 0, boundaryStageId: "reference_intake" }, { now: NOW, newRun });
  const historicalPlan = { ...sourcePlan, plan: { ...sourcePlan.plan, inheritedStages: sourcePlan.plan.inheritedStages.map(stage => {
    const copy = { ...stage }; delete copy.storageOrigin; return copy;
  }) } };
  const created = await createLegacyLinkedRun(historicalPlan, { tasksRoot });
  assert.ok(!("problems" in created)); if ("problems" in created) return;
  assert.equal(Object.hasOwn(created.record.inheritedStages[0], "storageOrigin"), false);
  const store = new FileRunStore(path.join(tasksRoot, created.taskId)), original = await store.readBytes(INHERITANCE_RECORD_PATH), provider = new ScriptedProvider();
  assert.notEqual((await (await LightweightEngine.open(store.root, { provider })).advance()).view.machine.kind, "technical_pause");
  assert.equal(provider.count, 1);
  const next = await createLinkedRun(store.root, { boundaryStageId: "source_resolution_digest" }, { tasksRoot });
  assert.ok(!("problems" in next)); if ("problems" in next) return;
  assert.equal(next.record.origin.taskId, created.taskId); assert.equal(next.record.legacy, undefined);
  const pins = next.record.inheritedStages[0].storageOrigin!;
  assert.equal(pins.sessionId, ID); assert.equal(pins.wireSha256, sourcePlan.plan.legacy!.wireSha256);
  const child = new FileRunStore(path.join(tasksRoot, next.taskId)), secondProvider = new ScriptedProvider();
  assert.notEqual((await (await LightweightEngine.open(child.root, { provider: secondProvider })).advance()).view.machine.kind, "technical_pause");
  assert.equal(secondProvider.count, 1);
  assert.deepEqual(await store.readBytes(INHERITANCE_RECORD_PATH), original, "backfill belongs only to the new writer, not the old record");
});

test("M14b nested program-classified copies preserve full bytes, field paths and canonical reconstruction without executable claims or path collisions", async () => {
  const large = "print('historical nested program')\n".repeat(3000), content = {
    groups: [{ programs: [{ fileName: "../same.py", content: "first code" }, { fileName: "../same.py", content: large }] }],
    nested: { "code/a": "slash code", "code:a": "colon code", [`script${"x".repeat(400)}`]: "long field name" },
    ScriptBucket: ["historical description", "historical script"], unrelated: "not classified",
  };
  const old = await source("in_progress", false, content), sourcePlan = await planLegacySource(old.reader,
    { rootKey: "copy", sessionId: ID, revision: 0, boundaryStageId: "reference_intake" }, { now: NOW, newRun });
  const fact = sourcePlan.plan.legacy!.artifacts.find(item => item.id.endsWith(":programming_plan"))!;
  const expected = [...legacyProgramStrings(content)], copies = fact.programCopies!;
  assert.equal(copies.length, 9); assert.equal(new Set(copies.map(copy => copy.path)).size, 9);
  for (const [index, copy] of copies.entries()) {
    assert.deepEqual(copy.fieldPath, expected[index].fieldPath);
    assert.deepEqual(await sourcePlan.readBytes(copy.path), Buffer.from(expected[index].text));
    assert.equal(copy.kind, "historical_code_related_string");
    assert.ok(copy.path.startsWith("inherited/programs/") && copy.path.length < 100 && !copy.path.includes(".."));
    assert.ok(sourcePlan.plan.registeredFiles.some(file => file.path === copy.path && file.originalName.includes(JSON.stringify(copy.fieldPath))));
  }
  const exported = JSON.parse((await sourcePlan.readBytes(fact.path)).toString()), restored = await reconstructLegacyArtifact(exported, fact.externalFields, path => sourcePlan.readBytes(path));
  assert.deepEqual(restored, content); assert.equal(legacySha256(legacyCanonical(restored)), fact.recordedCanonicalSha256);
  assert.deepEqual(Buffer.from(JSON.stringify(restored)), await old.reader.readStorageFile("copy", fact.storagePath!));
  assert.ok(sourcePlan.plan.inheritedStages[0].localNotes.some(note => note.kind === "historical_program_copy" && note.text.includes("not evidence of an executable or executed program")));
  for (const file of sourcePlan.plan.files) assert.ok(!(await sourcePlan.readBytes(file.originPath)).includes(Buffer.from(PROMPT)));
  let deep: unknown = "deep preserved string";
  for (let level = 0; level < 8000; level++) deep = { child: deep };
  const deepCopy = [...legacyProgramStrings({ program: deep })];
  assert.equal(deepCopy.length, 1); assert.equal(deepCopy[0].fieldPath.length, 8001); assert.equal(deepCopy[0].text, "deep preserved string");
});

test("M14 provenance follows only explicit checkpoint-and-digest inherited prefixes, never matching IDs or identical independent bytes", async t => {
  const root = await fixture("provenance"), reader = new LegacyTaskReader([{ key: "copy", path: root }]);
  type Session = Record<string, unknown> & { id: string; artifacts: ReturnType<typeof artifact>[] };
  function artifact(stageId: "reference_intake" | "evidence_synthesis", body: string) {
    const content = { body };
    return { id: `${stageId}:${stageId}`, stageId, kind: stageId, author: "stored author", content, sha256: legacySha256(legacyCanonical(content)) };
  }
  function session(id: string, body: string): Session {
    return { id, revision: 0, status: "paused", totalRequests: 0, attempts: [], terminal: null,
      stages: { reference_intake: { status: "accepted" }, calculation_need_check: { status: "accepted" }, evidence_synthesis: { status: "accepted", reason: "Unchanged historical reason." } },
      artifacts: [artifact("reference_intake", "Explicit early inherited material."), artifact("evidence_synthesis", body)] };
  }
  function fork(child: Session, parent: Session, inheritedCount: number, checkpointStageId = "calculation_need_check") {
    child.forkedFrom = { sourceSessionId: parent.id, sourceRevision: 0, sourceSnapshotSha256: legacySha256(JSON.stringify(parent)),
      sourceStatus: parent.status, sourceTerminalKind: null, sourceTotalRequests: parent.totalRequests, sourceAttemptCount: 0, checkpointStageId,
      inheritedArtifacts: child.artifacts.slice(0, inheritedCount).map(item => ({ id: item.id, sha256: item.sha256 })) };
  }
  async function save(value: Session) {
    await put(root, `sessions/${value.id}/revision-0.json`, { schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: value.id, revision: 0,
      previousSha256: null, payloadSha256: legacySha256(JSON.stringify(value)), session: value });
  }
  async function verify(values: Session[], expectedOwner: string, expectedLimit: boolean) {
    for (const value of values) await save(value);
    const selected = values.at(-1)!;
    const originals = await Promise.all(values.map(value => fs.readFile(path.join(root, "sessions", value.id, "revision-0.json"))));
    const planned = await planLegacySource(reader, { rootKey: "copy", sessionId: selected.id, revision: 0, boundaryStageId: "evidence_synthesis" }, { now: NOW, newRun });
    const fact = planned.plan.legacy!.artifacts.find(item => item.id === "evidence_synthesis:evidence_synthesis")!;
    assert.equal(fact.ownerSessionId, expectedOwner);
    const stage = planned.plan.inheritedStages.find(item => item.stageId === "evidence_synthesis")!;
    assert.equal(stage.deliveredInTask, expectedOwner); assert.equal(stage.author, "stored author");
    assert.ok(stage.localNotes.some(note => note.text.includes("Unchanged historical reason.")));
    assert.equal(stage.localNotes.some(note => note.kind === "historical_provenance_limit"), expectedLimit);
    assert.equal(planned.plan.limits.some(limit => limit.kind === "origin_state" && limit.path === fact.path && limit.detail.includes("ownership is not proven")), expectedLimit);
    assert.deepEqual(await planned.readBytes(fact.path), Buffer.from(JSON.stringify(selected.artifacts[1].content)));
    assert.equal(fact.canonicalSha256, legacySha256(legacyCanonical(selected.artifacts[1].content)));
    assert.equal(planned.plan.inheritedStages[0].deliveredInTask, values[0].id);
    for (const [index, value] of values.entries()) assert.deepEqual(await fs.readFile(path.join(root, "sessions", value.id, "revision-0.json")), originals[index]);
  }
  for (const identical of [false, true]) await t.test(`child independently produces ${identical ? "identical bytes" : "different bytes"} with a parent's stable ID after an earlier checkpoint`, async () => {
    const parent = session(`v4-prov-parent-${identical}`, "Parent later ES."), child = session(`v4-prov-child-${identical}`, identical ? "Parent later ES." : "Child independent ES.");
    fork(child, parent, 1); await verify([parent, child], child.id, true);
  });
  await t.test("a declared, checkpoint-covered and canonical-verified artifact traces to its pinned source", async () => {
    const parent = session("v4-prov-valid-parent", "Inherited ES."), child = session("v4-prov-valid-child", "Inherited ES.");
    fork(child, parent, 2, "evidence_synthesis"); await verify([parent, child], parent.id, false);
  });
  await t.test("an explicit entry outside the checkpoint cannot prove ownership", async () => {
    const parent = session("v4-prov-cut-parent", "ES beyond checkpoint."), child = session("v4-prov-cut-child", "ES beyond checkpoint.");
    fork(child, parent, 2); await verify([parent, child], child.id, true);
  });
  await t.test("bad canonical digest is preserved and visible but cannot prove ownership", async () => {
    const parent = session("v4-prov-sha-parent", "Original bad-digest ES."), child = session("v4-prov-sha-child", "Original bad-digest ES.");
    parent.artifacts[1].sha256 = child.artifacts[1].sha256 = "0".repeat(64);
    fork(child, parent, 2, "evidence_synthesis"); await verify([parent, child], child.id, true);
  });
  await t.test("an inconsistent pinned source snapshot cannot prove ownership", async () => {
    const parent = session("v4-prov-pin-parent", "Pinned ES."), child = session("v4-prov-pin-child", "Pinned ES.");
    fork(child, parent, 2, "evidence_synthesis"); (child.forkedFrom as Record<string, unknown>).sourceSnapshotSha256 = "0".repeat(64);
    // The early artifact also cannot trace through this broken edge; verify its storing task separately.
    await save(parent); await save(child);
    const planned = await planLegacySource(reader, { rootKey: "copy", sessionId: child.id, revision: 0, boundaryStageId: "evidence_synthesis" }, { now: NOW, newRun });
    assert.ok(planned.plan.legacy!.artifacts.every(item => item.ownerSessionId === child.id));
    assert.ok(planned.plan.limits.some(item => item.kind === "origin_state" && item.detail.includes("pinned source snapshot")));
    assert.deepEqual(await planned.readBytes(planned.plan.legacy!.artifacts[1].path), Buffer.from(JSON.stringify(child.artifacts[1].content)));
  });
  for (const continuous of [false, true]) await t.test(`nested forks ${continuous ? "trace all explicitly proved edges" : "stop at the middle task that independently produced the same bytes"}`, async () => {
    const parent = session(`v4-prov-grand-${continuous}`, "Same bytes in all three records."), middle = session(`v4-prov-middle-${continuous}`, "Same bytes in all three records."), child = session(`v4-prov-last-${continuous}`, "Same bytes in all three records.");
    fork(middle, parent, continuous ? 2 : 1, continuous ? "evidence_synthesis" : "calculation_need_check");
    fork(child, middle, 2, "evidence_synthesis"); await verify([parent, middle, child], continuous ? parent.id : middle.id, !continuous);
  });
});

test("M14b gold two boundaries: deterministic plans, old prompts absent, exported canonical reassembly and explicit size comparison", {
  timeout: 240_000,
  skip: process.env.AP_LW_SOURCE_ONLY_TESTS === "true" && !process.env.AP_LW_LEGACY_FIXTURE_REPOSITORY
    ? "source-only verification excludes the private M0/M1 archive" : false,
}, async () => {
  const root = path.join(LEGACY_REPO, "output", "lightweight-impl", "M1", "l0", "data", "isolated"), reader = new LegacyTaskReader([{ key: "isolated", path: root }]);
  const sessionId = "v4-9c71fb40-482f-7236-22d3-9de01c147fed";
  const prototypeCode = await fs.readFile(path.join(LEGACY_REPO, "output/lightweight-impl/M0/prototypes/dryrun-export2.js"), "utf8");
  const prototype = new Function("require", "process", "console", `${prototypeCode}\nreturn {files: noPrompt.length, bytes: noPrompt.reduce((sum, item) => sum + item[1], 0)};`) as
    (require: NodeRequire, process: { argv: string[] }, console: { log: () => void }) => { files: number; bytes: number };
  await reader.withCanonicalDerivations(async () => {
    const summaries = [];
    for (const boundaryStageId of ["evidence_synthesis", "calculation_need_check"] as const) {
      const options = { now: NOW, newRun }, selection = { rootKey: "isolated", sessionId, revision: 51, boundaryStageId };
      const one = await planLegacySource(reader, selection, options), two = await planLegacySource(reader, selection, options);
      const baseline = prototype(createRequire(import.meta.url), { argv: ["node", "prototype", root, sessionId, boundaryStageId] }, { log: () => {} });
      assert.deepEqual(previewOf(one.plan), previewOf(two.plan));
      assert.deepEqual(one.plan.files, two.plan.files);
      const categories: Record<string, { files: number; bytes: number }> = {};
      for (const file of one.plan.files) {
        const bytes = await one.readBytes(file.originPath);
        assert.equal(bytes.length, file.size);
        const category = file.target.split("/")[1], item = categories[category] ??= { files: 0, bytes: 0 }; item.files++; item.bytes += bytes.length;
        assert.ok(!/\.prompt\.txt$/.test(file.target));
      }
      for (const fact of one.plan.legacy!.artifacts) {
        const value = JSON.parse((await one.readBytes(fact.path)).toString()), reconstructed = await reconstructLegacyArtifact(value, fact.externalFields, target => one.readBytes(target));
        assert.equal(legacySha256(legacyCanonical(reconstructed)), fact.recordedCanonicalSha256);
      }
      const full = await reader.read("isolated", sessionId, 51);
      assert.equal(full?.artifacts.length, 68); assert.equal(full?.artifacts.filter(item => item.matches).length, 68);
      assert.ok(one.plan.afterBoundary.records.every(item => item.includes("exists after boundary")));
      const externalCount = one.plan.legacy!.artifacts.reduce((sum, item) => sum + item.externalFields.length, 0);
      const notes = one.plan.files.filter(file => file.target.startsWith("inherited/notes/") && file.kind === "version");
      const addedGoalAndAnchor = one.plan.files.filter(file => file.kind === "goal" || file.kind === "anchor");
      const programCopies = one.plan.files.filter(file => file.target.startsWith("inherited/programs/"));
      assert.equal(one.plan.files.length - baseline.files, externalCount + notes.length + addedGoalAndAnchor.length + programCopies.length);
      const extraBytes = notes.reduce((sum, file) => sum + file.size, 0) + addedGoalAndAnchor.reduce((sum, file) => sum + file.size, 0) + programCopies.reduce((sum, file) => sum + file.size, 0);
      assert.deepEqual(one.plan.legacy!.lineage.map(item => item.revision), [51, 30, 105]);
      summaries.push({ boundaryStageId, files: one.plan.files.length, bytes: one.plan.bytes, inheritedArtifacts: one.plan.legacy!.artifacts.length,
        externalFields: one.plan.legacy!.artifacts.reduce((sum, item) => sum + item.externalFields.length, 0), categories,
        prototype: baseline, delta: { files: one.plan.files.length - baseline.files, bytes: one.plan.bytes - baseline.bytes,
          externalFieldFiles: externalCount, noteCopies: notes.map(file => ({ path: file.target, bytes: file.size })), goalAndAnchor: addedGoalAndAnchor.map(file => ({ path: file.target, bytes: file.size })),
          programClassifiedCopies: { files: programCopies.length, bytes: programCopies.reduce((sum, file) => sum + file.size, 0), inventory: one.plan.legacy!.artifacts.flatMap(artifact => (artifact.programCopies ?? []).map(copy => ({ artifactId: artifact.id, ...copy }))) },
          externalizationByteDifference: one.plan.bytes - baseline.bytes - extraBytes }, calls: 0 });
    }
    const evidence = await fixture("source-plan-gold"); await put(evidence, "two-boundary-preview.json", { summaries });
  });
});
