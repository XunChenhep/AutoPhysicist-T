// M10a review, batch 2 (finding idx 0): the files registered in the origin before the cutoff (the user's uploads, what
// the tools retrieved, extracted or wrote) are exported into inherited/, and a linked run offers them as the origin did:
// the task's source files in full at level two in the Source stages 01-03, every registered file by path at level three,
// each labelled as inherited from the task that registered it; INHERITANCE.md lists them. Before the fix they were on disk
// but in no request and in no list (the material layer read only the new task's own run/files.jsonl). A chain of linked
// runs carries them on. Constructed tasks, scripted answers, the real source tools for write_file; nothing is sent.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { INHERITANCE_LIST_PATH, INHERITANCE_RECORD_PATH, type InheritanceRecord } from "../../src/lightweight/linkedRunRecords.js";
import { LightweightTasks } from "../../src/lightweight/service/tasks.js";
import { LIGHTWEIGHT_STAGES, type StageId } from "../../src/lightweight/stages.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { toolsFixture } from "./helpers/sourceFixtures.js";
import { readJson, readState, readText, tempDirectory } from "./helpers/taskFixture.js";

const STAGES = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const CONFIRMATION: StageId = "idea_confirmation";
const UPLOAD_TEXT = "UPLOADED-SOURCE-MARKER: the text of the user's source file.\n";
const WRITTEN_TEXT = "MODEL-WRITTEN-MARKER: notes the model kept.\n";

async function linked(originRoot: string, tasksRoot: string, boundaryStageId: StageId) {
  const created = await createLinkedRun(originRoot, { boundaryStageId }, { tasksRoot });
  assert.ok(!("problems" in created), JSON.stringify("problems" in created ? created.problems : null));
  return path.join(tasksRoot, created.taskId);
}

/** The first request of a task (one advance), its text and its input inventory. */
async function firstRequest(root: string) {
  const provider = new ScriptedProvider(constructedAnswer);
  const engine = await LightweightEngine.open(root, { provider });
  assert.equal((await engine.advance()).rejection, undefined);
  const request = provider.requests[0];
  return { request, inventory: await readJson<InputInventory>(root, callPaths(request.callId).inputs) };
}

test("M10a review: a linked run offers the origin's registered files (uploads, model-written files) from inherited/: in full in a Source stage, by path later, in a chain too, and INHERITANCE.md lists them (before: in no request)", async t => {
  const tasksRoot = await tempDirectory(t);
  const root = await LightweightEngine.createTask(tasksRoot, { researchNote: "", userGoal: { focusOrExclusions: "Linked-run sources fixture: no research." } });
  const tasks = new LightweightTasks(tasksRoot);
  const added = await tasks.addFile(path.basename(root), { fileName: "main.tex", mediaType: "text/x-tex", contentBase64: Buffer.from(UPLOAD_TEXT).toString("base64") });
  if ("rejection" in added) assert.fail(added.rejection.message);
  const tools = await toolsFixture(t, () => ({ status: 404, body: "" }));
  assert.equal((await tools.run(root, "write_file", { path: "working/notes.md", content: WRITTEN_TEXT })).outcome, "completed");
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(constructedAnswer) });
  await engine.setStopBoundary(CONFIRMATION);
  for (let step = 0; step < 12 && !(await readState(root)).position.delivered.includes(CONFIRMATION); step++) assert.equal((await engine.advance()).rejection, undefined);
  const upload = `inherited/${added.path}`;
  const written = "inherited/working/notes.md";

  // Boundary in the Source phase: the next stage (02) takes the task's source files in full at level two.
  const early = await linked(root, tasksRoot, STAGES[0]);
  const record = await readJson<InheritanceRecord>(early, INHERITANCE_RECORD_PATH);
  assert.deepEqual(record.registeredFiles?.map(file => [file.path, file.origin, file.registeredInTask]).sort(),
    [[upload, "user_provided", path.basename(root)], [written, "model_written", path.basename(root)]].sort());
  const list = await readText(early, INHERITANCE_LIST_PATH);
  assert.match(list, /^## Registered files inherited$/m);
  assert.ok(list.includes(`- ${upload}: user_provided "main.tex"`), list);
  assert.ok(list.includes(`- ${written}: model_written`), list);
  const second = await firstRequest(early);
  assert.equal(second.request.stageId, STAGES[1]);
  assert.ok(second.request.requestText.includes(UPLOAD_TEXT.trim()), "the inherited upload is in the request in full");
  const uploadEntry = second.inventory.entries.find(entry => entry.path === upload);
  assert.deepEqual([uploadEntry?.role, uploadEntry?.level, uploadEntry?.delivery], ["user_file", 2, "provided"]);
  assert.ok(second.request.requestText.includes(`User-provided file "main.tex", added ${added.addedAt}; inherited from ${path.basename(root)}`), "labelled as inherited, with the task that registered it");
  const writtenEntry = second.inventory.entries.find(entry => entry.path === written);
  assert.deepEqual([writtenEntry?.level, writtenEntry?.delivery], [3, "path_only"], "a model-written file is listed by path");

  // Boundary after Idea Selection (M10b's other candidate): Research Contract lists them by path at level three.
  const late = await linked(root, tasksRoot, CONFIRMATION);
  const contract = await firstRequest(late);
  assert.equal(contract.request.stageId, "research_target_contract");
  for (const file of [upload, written]) {
    const entry = contract.inventory.entries.find(item => item.path === file);
    assert.deepEqual([entry?.level, entry?.delivery], [3, "path_only"], file);
    assert.ok(contract.request.requestText.includes(`- ${file} (`), `${file} is listed by path`);
  }
  assert.ok(!contract.request.requestText.includes(UPLOAD_TEXT.trim()), "not in full after the Source stages");

  // A linked run of that linked run (after its own Research Contract): the files registered in the first origin come along.
  const chained = await linked(late, tasksRoot, "research_target_contract");
  const chainedRecord = await readJson<InheritanceRecord>(chained, INHERITANCE_RECORD_PATH);
  assert.deepEqual(chainedRecord.registeredFiles?.map(file => [file.path, file.registeredInTask]).sort(), [[upload, path.basename(root)], [written, path.basename(root)]].sort());
  assert.equal(await readText(chained, upload), UPLOAD_TEXT, "exported byte for byte at the same path");
  const dataNeed = await firstRequest(chained);
  assert.ok(dataNeed.inventory.entries.some(entry => entry.path === upload && entry.level === 3), "offered in the chained run as well");
});
