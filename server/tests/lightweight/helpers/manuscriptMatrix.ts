// The manuscript fixtures of M13a part A and the crash and write-failure injection of the current manuscript's write points
// (implementation plan M13a acceptance "注入矩阵扩展到稿件登记"; design M13a Part A, tests; decision D32). The quick layer
// (injectionMatrixManuscript.test.ts) injects each write point twice, as a failed write and as a crash (that write and every
// later one fail, as if the process had died), in the WritePoint form of budgetMatrix.ts; the V2 layer
// (v2/injectionMatrixManuscript2.v2.ts) injects every write of three scenarios the same way. The write points:
//   a Manuscript Review delivery with two manuscript files: stages/23-…/files/paper.tex, files/refs.bib, delivery.json,
//   run/registry.json, run/state.json (the commit's);
//   a user edit of a file of the current manuscript: its version file (versions/files/paper.v2.tex), the edit's line of run/edits.jsonl,
//   the file itself, run/edits-applied.jsonl.
// After each cell: the current manuscript as the rule judges it (researchRecords.ts currentManuscriptOf) is all old or all new;
// assertInvariants (with assertManuscriptRecords); the task is reopened as after a restart (crash) or continued (failure) and driven
// on; the next request carries exactly the manuscript the rule then names, with the bytes it names. Engineering fixtures only:
// synthetic text, no model call.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, type TestContext } from "node:test";
import { callPaths, type InputInventory } from "../../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions } from "../../../src/lightweight/engine.js";
import { currentManuscriptOf, type CurrentManuscript } from "../../../src/lightweight/researchRecords.js";
import { stageDirectory, type StageId } from "../../../src/lightweight/stages.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import type { ProviderAnswer, ProviderRequest } from "../../../src/lightweight/types.js";
import { ScriptedProvider, syntheticAnswer } from "./scriptedProvider.js";
import { structuredAnswer } from "./scriptedTools.js";
import { sharedRealTemplate, type RealTemplateName } from "./sharedRealTemplates.js";
import {
  assertInvariants, assertRequestRecords, copyTask, crashingStore, injector, normalizeWrite, readDelivery, readJson, readState, readText, removeTempDirectory, restart,
  restartedStore, TEMP_PREFIX,
} from "./taskFixture.js";

export const MANUSCRIPT_FIXTURE = "SYNTHETIC MANUSCRIPT FIXTURE - NOT RESEARCH";
export const MD: StageId = "manuscript_draft";
export const MR: StageId = "manuscript_review";
export const JFR: StageId = "journal_fit_review";
export const FR: StageId = "final_report";
/** The Manuscript Draft body: the manuscript (no manuscript-file block); the draft also gives two ordinary file blocks named like a manuscript. */
export const DRAFT_BODY = `${MANUSCRIPT_FIXTURE}\n\n# Title of the fixture\n\nAbstract and sections of the fixture, written in the stage body.\n`;
export const PAPER = `% ${MANUSCRIPT_FIXTURE}\n\\documentclass{revtex4-2}\n\\begin{document}\nRevised fixture text.\n\\end{document}\n`;
export const REFS = `% ${MANUSCRIPT_FIXTURE}\n@misc{fixture, title = {Fixture}}\n`;
export const paperPath = `${stageDirectory(MR)}/files/paper.tex`;
export const refsPath = `${stageDirectory(MR)}/files/refs.bib`;
export const draftBodyPath = `${stageDirectory(MD)}/body.md`;

/** The default answers: the draft with its body as the manuscript, Manuscript Review with paper.tex and refs.bib, the other stages synthetic. */
export function manuscriptAnswer(request: Pick<ProviderRequest, "stageId" | "callId">): ProviderAnswer {
  if (request.stageId === MD) return { text: structuredAnswer({ body: DRAFT_BODY, files: [{ name: "manuscript.md", content: `${MANUSCRIPT_FIXTURE}: an ordinary file.\n` },
    { name: "paper.tex", content: `% ${MANUSCRIPT_FIXTURE}: an ordinary file named like a manuscript.\n` }] }), finishReason: "stop" };
  if (request.stageId === MR) return { text: structuredAnswer({ body: `${MANUSCRIPT_FIXTURE}\nReview of the draft.\n`,
    files: [{ name: "paper.tex", content: PAPER, manuscript: true }, { name: "refs.bib", content: REFS, manuscript: true }] }), finishReason: "stop" };
  return syntheticAnswer(request);
}

// One directory for the templates of a test file, removed after its last test (a template is built once per process and copied by each test).
let templates: Promise<string> | null = null;
after(async () => { if (templates) await removeTempDirectory(await templates); });
const built = new Map<string, Promise<string>>();
function shared(name: string, build: (directory: string) => Promise<string>): Promise<string> {
  let template = built.get(name);
  if (!template) {
    templates ??= fs.mkdtemp(path.join(os.tmpdir(), TEMP_PREFIX));
    template = templates.then(async parent => {
      const directory = path.join(parent, name);
      await fs.mkdir(directory);
      const pooled = await sharedRealTemplate(name as RealTemplateName, directory);
      return pooled ? pooled.root : build(directory);
    });
    built.set(name, template);
  }
  return template;
}

/** A task whose Manuscript Draft is delivered (its body registered as the manuscript), waiting before Manuscript Review. Built once. */
export function atManuscriptReview(): Promise<string> {
  return shared("at-manuscript-review", async directory => {
    const root = await LightweightEngine.createTask(directory, { researchNote: `${MANUSCRIPT_FIXTURE}\n` });
    const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(manuscriptAnswer) });
    await engine.setStopBoundary(MD);
    await engine.setAuto(true);
    await engine.runAuto();
    await engine.setAuto(false);
    await engine.setStopBoundary(null);
    assert.deepEqual((await readState(root)).position.delivered.at(-1), MD);
    return root;
  });
}

/** The same task with Manuscript Review delivered with paper.tex and refs.bib (the current manuscript), waiting before Journal-Fit Review. Built once. */
export function afterManuscriptReview(): Promise<string> {
  return shared("after-manuscript-review", async directory => {
    const root = path.join(directory, path.basename(await atManuscriptReview()));
    await fs.cp(await atManuscriptReview(), root, { recursive: true });
    const engine = await restart(root, { provider: new ScriptedProvider(manuscriptAnswer) });
    assert.equal((await engine.advance()).rejection, undefined);
    assert.deepEqual((await readState(root)).position.delivered.at(-1), MR);
    return root;
  });
}

/** The current manuscript for the run's position, as {stageId, files with their last versions} (none and undetermined as such). */
export async function judged(root: string): Promise<string> {
  const state = await readState(root);
  const manuscript: CurrentManuscript = await currentManuscriptOf(new FileRunStore(root), state.position.delivered, state.position.inherited ?? []);
  if (manuscript.kind !== "determined") return manuscript.kind;
  return `${manuscript.stageId}: ${manuscript.files.map(file => `${file.path}@${file.lastEdit?.version ?? 1}`).join(", ")}`;
}

/** Drives the engine until the stage is delivered, with the exits a user would choose (an unknown outcome: the scripted answer imported). */
async function driveUntilDelivered(engine: LightweightEngine, root: string, stageId: StageId): Promise<void> {
  for (let step = 0; step < 12; step++) {
    if ((await readState(root)).position.delivered.includes(stageId)) return;
    const view = await engine.getState();
    if (view.machine.kind === "technical_pause") {
      const { cause } = view.machine;
      if (cause === "call_outcome_unknown") {
        const callId = view.openCall!.callId;
        assert.equal((await engine.executeExit("import_manual_answer", { callId, text: manuscriptAnswer({ stageId, callId }).text, declaredAuthorKind: "test-recovery" })).rejection, undefined);
      } else if (cause === "storage_io") assert.equal((await engine.executeExit("retry")).rejection, undefined);
      else assert.fail(`unexpected technical pause ${cause}: ${view.machine.detail}`);
    } else assert.equal((await engine.advance()).rejection, undefined);
  }
  assert.fail(`${stageId} was not delivered: ${JSON.stringify((await engine.getState()).machine)}`);
}

/**
 * The next request (of `next`, delivered here) carries exactly the current manuscript the rule names now: its level-two manuscript_file
 * entries are those files, provided, each with the bytes its last version has (the delivered bytes, or the edit's), and its label names
 * the edit when there is one.
 */
export async function nextRequestCarries(engine: LightweightEngine, root: string, provider: ScriptedProvider, next: StageId): Promise<void> {
  const state = await readState(root);
  const manuscript = await currentManuscriptOf(new FileRunStore(root), state.position.delivered, state.position.inherited ?? []);
  assert.equal(manuscript.kind, "determined");
  if (manuscript.kind !== "determined") return;
  await driveUntilDelivered(engine, root, next);
  const callId = (await readDelivery(root, next)).callIds.at(-1)!;
  const inventory = await readJson<InputInventory>(root, callPaths(callId).inputs);
  const entries = inventory.entries.filter(entry => entry.role === "manuscript_file");
  assert.deepEqual(entries.map(entry => [entry.path, entry.level, entry.delivery]), manuscript.files.map(file => [file.path, 2, "provided"]), `${next}: the request carries the current manuscript`);
  const text = provider.requests.find(request => request.callId === callId)?.requestText ?? await readText(root, callPaths(callId).request);
  for (const [index, file] of manuscript.files.entries()) {
    assert.equal(entries[index].sha256, file.lastEdit?.sha256 ?? file.deliveredSha256, `${file.path}: the bytes of its version ${file.lastEdit?.version ?? 1}`);
    assert.equal(text.includes(`user edit version ${file.lastEdit?.version} saved`), file.lastEdit?.kind === "edit", `${file.path}: the label names the edit when there is one`);
  }
  await assertRequestRecords(root, provider.requests.filter(request => request.callId === callId));
}

export const NEW_PAPER = `% ${MANUSCRIPT_FIXTURE}\n\\documentclass{revtex4-2}\n\\begin{document}\nThe user's version of the fixture text.\n\\end{document}\n`;

export interface ManuscriptScenario {
  name: string;
  template(): Promise<string>;
  operation(engine: LightweightEngine): Promise<unknown>;
  /** The judgements before and after the operation (judged). */
  before: string;
  after: string;
  /** The stage the operation delivers (driven to after the injection), if any; then the stage whose request is checked. */
  delivers: StageId | null;
  next: StageId;
}

/** The three scenarios (V1 of acceptance: a review with a new manuscript, a review without one, a user edit). */
export const SCENARIOS: Record<"review_with_manuscript" | "review_without_manuscript" | "edit", ManuscriptScenario> = {
  review_with_manuscript: { name: "a Manuscript Review delivery with two manuscript files", template: atManuscriptReview, operation: engine => engine.advance(),
    before: `${MD}: ${draftBodyPath}@1`, after: `${MR}: ${paperPath}@1, ${refsPath}@1`, delivers: MR, next: JFR },
  review_without_manuscript: { name: "a Journal-Fit Review delivery without manuscript files", template: afterManuscriptReview, operation: engine => engine.advance(),
    before: `${MR}: ${paperPath}@1, ${refsPath}@1`, after: `${MR}: ${paperPath}@1, ${refsPath}@1`, delivers: JFR, next: FR },
  edit: { name: "a user edit of a file of the current manuscript", template: afterManuscriptReview, operation: engine => engine.editFile({ path: paperPath, content: NEW_PAPER }),
    before: `${MR}: ${paperPath}@1, ${refsPath}@1`, after: `${MR}: ${paperPath}@2, ${refsPath}@1`, delivers: null, next: JFR },
};

/** The writes a scenario's operation makes on a copy of its template, normalized. */
export async function scenarioWrites(t: TestContext, scenario: ManuscriptScenario): Promise<string[]> {
  const root = await copyTask(t, { root: await scenario.template() });
  const record = injector();
  const engine = new LightweightEngine(root, { provider: new ScriptedProvider(manuscriptAnswer), store: { ...restartedStore(), beforeWrite: record.hook } });
  await scenario.operation(engine);
  return record.writes.map(normalizeWrite);
}

/** One cell: the scenario's operation with write #index failed or crashed, then the checks of the header. */
export async function manuscriptCell(t: TestContext, scenario: ManuscriptScenario, index: number, mode: "fail" | "crash", label: string): Promise<void> {
  const root = await copyTask(t, { root: await scenario.template() });
  const provider = new ScriptedProvider(manuscriptAnswer);
  const options: EngineOptions = { provider };
  const inject = injector({ index, mode });
  const crashing = new LightweightEngine(root, { ...options, store: crashingStore(inject) });
  await Promise.resolve(scenario.operation(crashing)).catch(() => undefined);
  assert.equal(normalizeWrite(inject.writes[index] ?? "(no such write)"), label, "the injected write is the one the cell names");
  const engine = mode === "fail" ? crashing : await restart(root, { ...options, store: restartedStore() });
  const afterInjection = await judged(root);
  assert.ok([scenario.before, scenario.after].includes(afterInjection), `the current manuscript is all old or all new: ${afterInjection}`);
  await assertInvariants(root);
  if (scenario.delivers) {
    await driveUntilDelivered(engine, root, scenario.delivers);
    assert.equal(await judged(root), scenario.after, "once delivered, the current manuscript is the new one");
  } else if (afterInjection === scenario.before) {
    // The edit was not registered: the user saves it again (the page answered with the failure), and it is registered then.
    assert.equal((await engine.editFile({ path: paperPath, content: NEW_PAPER })).edit?.kind, "saved");
    assert.equal(await judged(root), scenario.after);
  }
  await nextRequestCarries(engine, root, provider, scenario.next);
  await assertInvariants(root);
}

/** The quick layer's write points (decision D32: each new write point failed and crashed once): the label and its occurrence among the scenario's writes. */
export const QUICK_WRITE_POINTS: { scenario: keyof typeof SCENARIOS; label: string; occurrence: number | "last" }[] = [
  { scenario: "review_with_manuscript", label: `write:${paperPath}`, occurrence: 1 },
  { scenario: "review_with_manuscript", label: `write:${refsPath}`, occurrence: 1 },
  { scenario: "review_with_manuscript", label: `write:${stageDirectory(MR)}/delivery.json`, occurrence: 1 },
  { scenario: "review_with_manuscript", label: "write:run/registry.json", occurrence: "last" },
  { scenario: "review_with_manuscript", label: "write:run/state.json", occurrence: "last" },
  { scenario: "edit", label: `write:${stageDirectory(MR)}/versions/files/paper.v2.tex`, occurrence: 1 },
  { scenario: "edit", label: "append:run/edits.jsonl", occurrence: "last" },
  { scenario: "edit", label: `write:${paperPath}`, occurrence: 1 },
  { scenario: "edit", label: "append:run/edits-applied.jsonl", occurrence: 1 },
];
