// SYNTHETIC / NOT RESEARCH. In-memory request composition only; no provider, tool execution, interpreter or task writes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths } from "../../src/lightweight/calls.js";
import { INHERITANCE_RECORD_PATH, inheritedPath } from "../../src/lightweight/linkedRunRecords.js";
import { sha256, stageMaterialSpec, type MaterialSource } from "../../src/lightweight/materials.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { composeRequest, shapeWouldChangeRequest, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { reviewModeOf } from "../../src/lightweight/reviewMode.js";
import { readReviewerModel, RUN_CONFIG_PATH } from "../../src/lightweight/reviewer.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import type { CallMeta, RequestShape, RunState } from "../../src/lightweight/types.js";

const WRITING_CHAIN = ["evidence_synthesis", "manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"] as const;
type WritingStage = typeof WRITING_CHAIN[number];
const CONTRACT = "research_target_contract" as const;
const NOW = "2026-10-11T00:00:00.000Z";
const CALL = "call-00000000-0000-4000-8000-000000000088";
const FIXTURE = "SYNTHETIC CONTRACT MATERIAL PRIORITY FIXTURE - NOT RESEARCH";
const ADVERSE = "Withdrawn fixture claim remains withdrawn. Unperformed fixture work remains unperformed.\n";
const CONTRACT_TEXT = `${FIXTURE}\nContract body supplied verbatim, including its Unicode boundary: 合同🔬.\n${ADVERSE}${"Synthetic contract condition, without prescribed scientific fields.\n".repeat(220)}`;

/** No filesystem implementation is used: every read, lookup and write route used by composition is intercepted. */
class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  readonly reads: string[] = [];
  writes = 0;
  constructor() { super("F:/synthetic-contract-material-priority-memory-store-never-created"); }
  put(relative: string, value: string | Buffer | object): void {
    this.contents.set(relative, Buffer.isBuffer(value) ? Buffer.from(value)
      : Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`, "utf8"));
  }
  private absent(relative: string): StorageIoError {
    return new StorageIoError("read", relative, Object.assign(new Error("Synthetic absent file"), { code: "ENOENT" }));
  }
  override async readBytes(relative: string): Promise<Buffer> {
    this.reads.push(relative);
    const bytes = this.contents.get(relative);
    if (bytes === undefined) throw this.absent(relative);
    return Buffer.from(bytes);
  }
  override async readText(relative: string): Promise<string> { return (await this.readBytes(relative)).toString("utf8"); }
  override async exists(relative: string): Promise<boolean> { return this.contents.has(relative); }
  override async fileSize(relative: string): Promise<number> {
    const bytes = this.contents.get(relative);
    if (bytes === undefined) throw this.absent(relative);
    return bytes.length;
  }
  override async fileStat(relative: string): Promise<{ size: number; mtimeNs: string } | null> {
    const bytes = this.contents.get(relative);
    return bytes === undefined ? null : { size: bytes.length, mtimeNs: "0" };
  }
  override async pathKind(relative: string): Promise<"file" | "directory" | "missing"> {
    return this.contents.has(relative) ? "file" : [...this.contents.keys()].some(key => key.startsWith(`${relative}/`)) ? "directory" : "missing";
  }
  override async list(relative: string): Promise<string[]> {
    return [...new Set([...this.contents.keys()].filter(key => key.startsWith(`${relative}/`))
      .map(key => key.slice(relative.length + 1).split("/")[0]))].sort();
  }
  private cannotWrite(): never { this.writes++; throw new Error("Contract material composition must not write"); }
  override async writeText(): Promise<void> { this.cannotWrite(); }
  override async writeJson(): Promise<void> { this.cannotWrite(); }
  override async appendText(): Promise<void> { this.cannotWrite(); }
  snapshot(): [string, string][] { return [...this.contents].map(([relative, bytes]) => [relative, sha256(bytes)]); }
}

const isContract = (source: MaterialSource) => source.origin.kind === "stage" && source.origin.stageId === CONTRACT;
type Composed = Awaited<ReturnType<typeof composeRequest>>;
function entryOf(composed: Composed, relative: string): InputEntry {
  const entries = composed.inventory.entries.filter(entry => entry.path === relative);
  assert.equal(entries.length, 1, `${relative}: exactly one inventory entry`);
  return entries[0];
}

/** Actual generated material specs are used; no override can make the core priority cases pass. */
function fixture(stageId: WritingStage, inherited: boolean, options: { contract?: string; pressure?: boolean } = {}) {
  const store = new MemoryStore();
  const prefix = LIGHTWEIGHT_STAGES.slice(0, stageIndex(stageId)).map(stage => stage.id);
  const inheritedStages = inherited ? prefix.slice(0, stageIndex(CONTRACT) + 1) : [];
  const delivered = prefix.slice(inheritedStages.length);
  const pathOf = (source: StageId, name: "body.md" | "delivery.json") => {
    const relative = `${stageDirectory(source)}/${name}`;
    return inheritedStages.includes(source) ? inheritedPath(relative) : relative;
  };
  for (const source of prefix) {
    const ownBodyPath = `${stageDirectory(source)}/body.md`;
    store.put(pathOf(source, "body.md"), `${FIXTURE}\nOriginal ${source} neighbour.\n${ADVERSE}`);
    store.put(pathOf(source, "delivery.json"), { bodyPath: ownBodyPath, deliveredAt: NOW, files: [], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  }
  store.put(RESEARCH_NOTE_PATH, `${FIXTURE}\nCurrent note stays complete.\n${ADVERSE}`);
  const contractPath = pathOf(CONTRACT, "body.md"), contractRecord = pathOf(CONTRACT, "delivery.json");
  const contract = Buffer.from(options.contract ?? CONTRACT_TEXT, "utf8");
  store.put(contractPath, contract);
  if (inherited) store.put(INHERITANCE_RECORD_PATH, {
    schemaVersion: 1, kind: "autophysicist-lightweight-inheritance", origin: { taskId: "synthetic-origin" },
    inheritedStages: inheritedStages.map(source => ({ stageId: source })), records: [], registeredFiles: [],
  });
  // A separately registered manuscript keeps a Draft stage body distinct from the current manuscript in stages 24-25.
  if (prefix.includes("manuscript_draft")) {
    const directory = stageDirectory("manuscript_draft"), bodyPath = `${directory}/body.md`, manuscriptPath = `${directory}/files/synthetic-manuscript.md`;
    store.put(manuscriptPath, `${FIXTURE}\nSynthetic current manuscript.\n${ADVERSE}`);
    store.put(`${directory}/delivery.json`, { bodyPath, deliveredAt: NOW, files: [manuscriptPath], manuscriptFiles: [manuscriptPath], callIds: [], stageCallIds: [] });
  }
  const spec = stageMaterialSpec(stageId);
  const pressureSource = spec.level3.find(source => source.origin.kind === "stage" && source.origin.stageId !== CONTRACT && source.parts.includes("body"));
  assert.ok(pressureSource && pressureSource.origin.kind === "stage", `${stageId}: an upstream supporting body exists at level three`);
  const pressurePath = pathOf(pressureSource.origin.stageId, "body.md");
  if (options.pressure !== false) store.put(pressurePath, `${FIXTURE}\nMechanical capacity pressure: ${"界".repeat(220_000)}\n`);
  const neighbour = stageId === "evidence_synthesis" ? "computation_review" : "evidence_synthesis";
  const neighbourPath = pathOf(neighbour, "body.md"), neighbourBytes = Buffer.from(store.contents.get(neighbourPath)!);
  const state: RunState = { ...initialRunState(NOW), position: { stageId, delivered, ...(inherited ? { inherited: inheritedStages } : {}) } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 1,
    answerSoFar: [], continuation: null, toolRounds: [] };
  const compose = async (shape: RequestShape = "full", overrides: Partial<RequestContext> = {}, tolerateMissingInputs = false) => {
    const before = store.snapshot();
    try {
      return await composeRequest(store, { ...state, requestShape: shape }, CALL, LIGHTWEIGHT_FLOW.version,
        { ...context, ...overrides }, { tolerateMissingInputs });
    } finally {
      assert.deepEqual(store.snapshot(), before, "composition changes no fixture bytes, including on failure");
      assert.equal(store.writes, 0, "no task or call writes");
    }
  };
  return { store, state, compose, contract, contractPath, contractRecord, pressurePath, neighbourPath, neighbourBytes };
}

function assertContractOriginal(f: ReturnType<typeof fixture>, composed: Composed, delivery: InputEntry["delivery"]): void {
  const entry = entryOf(composed, f.contractPath);
  assert.equal(entry.level, 2);
  assert.equal(entry.delivery, delivery);
  assert.equal(entry.bytes, f.contract.length);
  assert.equal(entry.sha256, sha256(f.contract));
  assert.equal(entry.ranges, undefined, "text contract has no hidden mechanical excerpt");
  if (delivery === "provided") assert.ok(composed.text.includes(f.contract.toString("utf8")), "the exact original UTF-8 body is in this request");
}

test("M88: all five synthesis/writing stages name the Contract body once at level two, never at level three", () => {
  for (const stageId of WRITING_CHAIN) {
    const spec = stageMaterialSpec(stageId), sources = spec.level2.filter(isContract);
    assert.equal(sources.length, 1, stageId);
    assert.deepEqual(sources[0].parts, ["body"], "only the existing original body is promoted");
    assert.equal(sources[0].provide, "full");
    assert.equal(sources[0].shrinkTo, null);
    assert.equal(spec.level3.some(isContract), false, stageId);
    // Flow 1.5.0 (M287 part B, F6): the supporting level-three bodies named alone go as their leads; the Contract is never one.
    for (const source of spec.level3) if (source.provide === "lead") assert.ok(!isContract(source) && source.parts.length === 1 && source.parts[0] === "body", stageId);
  }
});

test("M88 with flow 1.5.0 (F6): where the pressure source is a lead, its pressure body (no second heading) is complete before the walk, which still releases it", () => {
  // The synthetic pressure body of the fixture has no "## " heading, so a lead of it is the body complete (materials.ts leadExcerpt):
  // the 210k fixture keeps its pressure, and the walk must release it exactly as before 1.5.0 (the tests below, unchanged).
  assert.deepEqual(WRITING_CHAIN.map(stageId => {
    const pressure = stageMaterialSpec(stageId).level3.find(source => source.origin.kind === "stage" && source.origin.stageId !== CONTRACT && source.parts.includes("body"));
    return [stageId, pressure?.origin.kind === "stage" ? pressure.origin.stageId : null, pressure?.provide];
  }), [["evidence_synthesis", "programming_plan", "lead"], ["manuscript_draft", "derivation_execution", "full"], ["manuscript_review", "derivation_execution", "full"],
    ["journal_fit_review", "manuscript_draft", "lead"], ["final_report", "manuscript_draft", "lead"]]);
});

for (const stageId of WRITING_CHAIN) for (const inherited of [false, true]) {
  const origin = inherited ? "inherited" : "own";
  test(`M88 ${stageId}, ${origin}: at 210k release level-three pressure, keep the original Contract complete and unique`, async () => {
    const f = fixture(stageId, inherited);
    const full = await f.compose();
    assertContractOriginal(f, full, "provided");
    assert.equal(entryOf(full, f.pressurePath).delivery, "provided");
    assert.ok(estimateTokens(full.text) > 210_000, "the declared-limit walk must actually run");
    const limited = await f.compose("full", { declaredLimit: { modelId: "synthetic-contract-priority", inputTokens: 210_000 } });
    assertContractOriginal(f, limited, "provided");
    assert.equal(entryOf(limited, f.pressurePath).delivery, "path_only");
    assert.ok(limited.limitWalk?.steps.includes(`level3:${f.pressurePath}`));
    assert.ok(limited.limitWalk?.steps.every(step => step.startsWith("level3:")), "supporting materials are released before any direct object");
    assert.equal(limited.limitWalk?.stillOver, false);
    assert.equal(entryOf(limited, f.neighbourPath).delivery, "provided");
    assert.ok(limited.text.includes(f.neighbourBytes.toString("utf8")));
    assert.equal(limited.inventory.entries.some(entry => entry.path === `${inherited ? "" : "inherited/"}${stageDirectory(CONTRACT)}/body.md`), false,
      "inheritance never creates a second path for the same contract");
  });
  test(`M88 ${stageId}, ${origin}: paths with a reader releases the Contract and retains its original path/hash`, async () => {
    const f = fixture(stageId, inherited, { pressure: false });
    const paths = await f.compose("paths");
    assertContractOriginal(f, paths, "path_only");
    assert.ok(!paths.text.includes(CONTRACT_TEXT), "a released body is not silently still present");
    assert.match(paths.text, /read_file/);
    assert.ok(paths.text.includes(f.contractPath));
  });
  test(`M88 ${stageId}, ${origin}: no-reader wrap-up keeps unpressured originals and exact Contract identity under pressure`, async () => {
    const f = fixture(stageId, inherited, { pressure: false });
    const wrapup: Partial<RequestContext> = { plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" },
      offeredTools: [], withheld: { reason: "rounds_exhausted" }, declaredLimit: null };
    for (const shape of ["full", "reduced", "paths"] as const) {
      const unpressured = await f.compose(shape, wrapup);
      assertContractOriginal(f, unpressured, "provided");
      assert.equal(entryOf(unpressured, f.neighbourPath).delivery, "provided");
      assert.ok(unpressured.text.includes(ADVERSE));
      const composed = await f.compose(shape, { ...wrapup, declaredLimit: { modelId: "synthetic-no-reader", inputTokens: 1 } });
      assertContractOriginal(f, composed, "path_only");
      assert.equal(composed.limitWalk?.stillOver, true, "the estimate is observable, not a local admission gate");
      assert.ok(composed.limitWalk?.steps.includes(`level2:${f.contractPath}`), "finishing pressure uses existing per-object steps");
      const neighbour = entryOf(composed, f.neighbourPath);
      assert.equal(neighbour.delivery, "path_only"); assert.equal(neighbour.bytes, f.neighbourBytes.length); assert.equal(neighbour.sha256, sha256(f.neighbourBytes));
      assert.ok(!composed.text.includes(CONTRACT_TEXT), "path-only Contract is not falsely shown as supplied");
      assert.ok(composed.text.includes(f.contractPath)); assert.match(composed.text, /offers no tool|no tools|not offered/i);
      assert.ok(composed.text.includes(ADVERSE));
    }
  });
}

for (const inherited of [false, true]) {
  test(`M88 large ${inherited ? "inherited" : "own"} Contract remains reclaimable under declared pressure`, async () => {
    const f = fixture("evidence_synthesis", inherited, { contract: `${FIXTURE}\n${"大".repeat(90_000)}\n${ADVERSE}`, pressure: false });
    const full = await f.compose();
    assertContractOriginal(f, full, "provided");
    const limited = await f.compose("full", { declaredLimit: { modelId: "synthetic-large-contract", inputTokens: 1 } });
    assertContractOriginal(f, limited, "path_only");
    assert.ok(limited.limitWalk?.steps.includes(`level2:${f.contractPath}`), "priority is not permanent residency");
    assert.equal(limited.limitWalk?.stillOver, true);
    assert.ok(limited.text.includes(f.contractPath));
  });
  test(`M88 missing ${inherited ? "inherited" : "own"} Contract body: strict storage failure, tolerant missing, intact neighbours`, async () => {
    const f = fixture("evidence_synthesis", inherited, { pressure: false });
    f.store.contents.delete(f.contractPath);
    await assert.rejects(f.compose(), error => error instanceof StorageIoError && error.relativePath === f.contractPath);
    const tolerant = await f.compose("full", {}, true);
    const entry = entryOf(tolerant, f.contractPath);
    assert.deepEqual([entry.level, entry.delivery, entry.bytes, entry.sha256], [2, "missing", null, null]);
    assert.equal(tolerant.missing.filter(item => item.path === f.contractPath).length, 1);
    assert.ok(tolerant.text.includes(`Not available: ${f.contractPath} could not be read`));
    assert.equal(entryOf(tolerant, f.neighbourPath).delivery, "provided");
    assert.ok(tolerant.text.includes(f.neighbourBytes.toString("utf8")));
    assert.ok(!tolerant.text.includes(CONTRACT_TEXT), "missing body is not reconstructed from the note or another delivery");
  });
  for (const badRecord of ["not JSON", { bodyPath: 88, files: [] }]) {
    test(`M88 ${inherited ? "inherited" : "own"} Contract record (${typeof badRecord === "string" ? "bad JSON" : "bad bodyPath"}): disclose that record, retain readable body and neighbours`, async () => {
      const f = fixture("evidence_synthesis", inherited, { pressure: false });
      f.store.put(f.contractRecord, badRecord);
      await assert.rejects(f.compose(), error => error instanceof StorageIoError && error.relativePath === f.contractRecord);
      const tolerant = await f.compose("full", {}, true);
      assert.equal(tolerant.missing.filter(item => item.path === f.contractRecord).length, 1);
      assertContractOriginal(f, tolerant, "provided");
      assert.equal(entryOf(tolerant, f.neighbourPath).delivery, "provided");
      assert.ok(tolerant.text.includes(f.neighbourBytes.toString("utf8")));
    });
  }
}

test("M88 contract-only capacity shape changes keep the existing reader rule and skip a reduced shape that changes nothing", async () => {
  const f = fixture("evidence_synthesis", false, { pressure: false });
  const materialOverrides = { evidence_synthesis: { level2: [{ stage: CONTRACT, parts: ["body"] }], level3: [] } };
  for (const readTool of [false, true]) {
    assert.equal(await shapeWouldChangeRequest(f.store, f.state, { from: "full", to: "reduced", readTool, materialOverrides }), false);
    assert.equal(await shapeWouldChangeRequest(f.store, f.state, { from: "full", to: "paths", readTool, materialOverrides }), readTool);
  }
  assert.equal(f.store.writes, 0);
});

test("M88 material priority does not require a scientific schema or successful claims in the Contract text", async () => {
  const f = fixture("evidence_synthesis", false, { contract: `${FIXTURE}\n${ADVERSE}No calculation was run; no schema headings were supplied.\n`, pressure: false });
  const composed = await f.compose("reduced", { offeredTools: [], withheld: { reason: "no_tools_configured" } });
  assertContractOriginal(f, composed, "provided");
  assert.deepEqual(composed.missing, []);
  assert.equal(composed.toolsWithdrawn, false);
  assert.ok(composed.text.includes(ADVERSE));
});

/** Synthetic received-call metadata only; this does not prepare, send or import an actual call. */
function receivedMeta(callId: string, stageId: StageId, model: string, modelRole: "author" | "reviewer"): CallMeta {
  return { schemaVersion: 1, callId, stageId, channel: "manual", status: "received",
    history: [{ status: "prepared", at: NOW }, { status: "sent", at: NOW }, { status: "received", at: NOW }],
    model: { id: model }, modelRole, author: { kind: "synthetic fixture", declared: true }, requestShape: "full", preparedAt: NOW,
    definitionVersion: LIGHTWEIGHT_FLOW.version, definitionContentSha256: "8".repeat(64), releaseFingerprint: "9".repeat(64),
    receipt: { finishReason: "stop", receivedAt: NOW } };
}

/** Adds origin facts during fixture setup, before the no-write snapshot; source bytes and manuscript registration remain original. */
function reviewFixture(stageId: "manuscript_review" | "journal_fit_review", reviewer: string, contractWriter: string) {
  const f = fixture(stageId, false, { pressure: false });
  for (const source of f.state.position.delivered) {
    const directory = stageDirectory(source), relative = `${directory}/delivery.json`;
    const record = JSON.parse(f.store.contents.get(relative)!.toString("utf8")) as { bodyPath: string; files: string[] };
    const writer = source === CONTRACT ? contractWriter : reviewer;
    const callId = `call-00000000-0000-4000-8000-${String(stageIndex(source) + 1).padStart(12, "0")}`;
    f.store.put(callPaths(callId).meta, receivedMeta(callId, source, writer, "author"));
    const fileSha256 = Object.fromEntries([record.bodyPath, ...record.files].map(relative => [relative, sha256(f.store.contents.get(relative)!)]));
    f.store.put(relative, { ...record, callIds: [callId], stageCallIds: [callId], model: { id: writer }, fileSha256 });
  }
  f.store.put(RUN_CONFIG_PATH, { schemaVersion: 1, reviewerModelId: reviewer, savedAt: NOW });
  const reviewCall = receivedMeta(CALL, stageId, reviewer, "reviewer");
  f.store.put(callPaths(CALL).meta, reviewCall);
  return { ...f, reviewCall };
}

function assertReviewInputs(f: ReturnType<typeof reviewFixture>, composed: Composed): void {
  assertContractOriginal(f, composed, "provided");
  assert.equal(entryOf(composed, `${stageDirectory("evidence_synthesis")}/body.md`).level, 2);
  const draftBody = entryOf(composed, `${stageDirectory("manuscript_draft")}/body.md`);
  assert.equal(draftBody.level, f.state.position.stageId === "manuscript_review" ? 2 : 3, "the original Draft body retains its configured place");
  const manuscript = entryOf(composed, `${stageDirectory("manuscript_draft")}/files/synthetic-manuscript.md`);
  assert.deepEqual([manuscript.level, manuscript.delivery, manuscript.role], [2, "provided", "manuscript_file"]);
}

test("M88 review attribution: the added L2 Contract author changes MR/JFR to mixed when their selected reviewer wrote the other direct objects", async () => {
  const reviewer = "synthetic-selected-reviewer", contractWriter = "synthetic-contract-writer";
  for (const stageId of ["manuscript_review", "journal_fit_review"] as const) {
    const f = reviewFixture(stageId, reviewer, contractWriter);
    const selected = await readReviewerModel(f.store);
    assert.equal(selected, reviewer);
    const composed = await f.compose();
    assertReviewInputs(f, composed);
    f.store.put(callPaths(CALL).inputs, composed.inventory);
    const before = f.store.snapshot();
    const mode = await reviewModeOf(f.store, stageId, [f.reviewCall], selected);
    const contracts = mode.calls[0].received.filter(item => item.path === f.contractPath);
    assert.equal(contracts.length, 1);
    const contract = contracts[0];
    assert.deepEqual([contract.deliveredIn, contract.bytes, contract.sha256, contract.delivery],
      [CONTRACT, f.contract.length, sha256(f.contract), "provided"]);
    assert.deepEqual(contract.writtenBy, [contractWriter], "the author comes from the received origin call metadata");
    assert.equal(contract.changedAfterDelivery, undefined);
    assert.deepEqual(new Set(mode.authorModels), new Set([reviewer, contractWriter]));
    assert.deepEqual([mode.sameAsAuthor, mode.calls[0].sameAsAuthor], ["mixed", "mixed"]);
    assert.deepEqual([mode.reviewerModelChosen, mode.models, mode.calls[0].modelRole], [reviewer, [reviewer], "reviewer"]);
    assert.equal(await readReviewerModel(f.store), reviewer, "attribution leaves the saved reviewer selection intact");
    assert.match(mode.text, /not an external or independent peer review/);
    assert.deepEqual(f.store.snapshot(), before, "origin delivery records, call metadata, inventories and configuration are not rewritten");
    assert.equal(f.store.writes, 0);
  }
});

test("M88 review attribution: repeated same-model MR/JFR sources stay same and do not establish independent peer review", async () => {
  const model = "synthetic-common-writer-and-reviewer";
  for (const stageId of ["manuscript_review", "journal_fit_review"] as const) {
    const f = reviewFixture(stageId, model, model);
    const composed = await f.compose();
    assertReviewInputs(f, composed);
    f.store.put(callPaths(CALL).inputs, composed.inventory);
    const before = f.store.snapshot();
    const mode = await reviewModeOf(f.store, stageId, [f.reviewCall], await readReviewerModel(f.store));
    assert.deepEqual(mode.authorModels, [model], "multiple recorded source stages do not imply multiple authors");
    assert.deepEqual([mode.sameAsAuthor, mode.calls[0].sameAsAuthor], ["same", "same"]);
    assert.deepEqual(mode.calls[0].received.find(item => item.path === f.contractPath)?.writtenBy, [model]);
    assert.deepEqual([mode.reviewerModelChosen, mode.models], [model, [model]]);
    assert.equal(await readReviewerModel(f.store), model);
    assert.match(mode.text, /not an external or independent peer review/);
    assert.deepEqual(f.store.snapshot(), before);
    assert.equal(f.store.writes, 0);
  }
});
