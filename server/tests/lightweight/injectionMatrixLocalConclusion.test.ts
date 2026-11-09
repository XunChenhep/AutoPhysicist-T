// Crash and write-failure injection of the local part of the Final Report (M13a part D; implementation plan M13a acceptance "注入矩阵扩展到
// …本地结论版本"; design V6, Part D tests; decision D32; standing rule: every new persistent write joins the matrix). On a flow-complete
// task whose PDFs are compiled and whose version 1 is written (helpers/localConclusion.ts serviceBase), a change made outside the
// application is planted and one of three triggers runs through the service: a user edit (the sync after an edit), a regenerate of a
// reading version (the sync at its job's end, onAttemptEnd) and the startup scan. Each writes, through the service's store: the
// registration of the change after the Final Report (decision D6: the external_edit event, the version file, the edits.jsonl record and
// its activity entry), then version 2 (the file, its line of final/local-conclusions.jsonl, its activity entry). Every one of these
// writes is failed and crashed once under each trigger (two cells per write point and trigger); the writes of the engine's and the PDF
// queue's stores under the same triggers are enumerated in the V2 layer (v2/injectionMatrixLocalConclusion2.v2.ts). Each cell restarts
// the service and checks (localCell): versions 1 and 2 exactly, each with its bytes and nothing else in final/, version 1 unchanged, the
// change registered once, the Final Report's files and the run state unchanged, no model call.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { localCell, QUICK_LOCAL_WRITES, triggerWrites, type LocalTrigger } from "./helpers/localConclusion.js";

const TRIGGERS: readonly LocalTrigger[] = ["edit", "pdf", "startup"];

/** The writes of each trigger, recorded once in this process. */
const recorded = new Map<LocalTrigger, Promise<string[]>>();
const writesOf = (t: TestContext, trigger: LocalTrigger) => {
  if (!recorded.has(trigger)) recorded.set(trigger, triggerWrites(t, trigger));
  return recorded.get(trigger)!;
};

for (const trigger of TRIGGERS) {
  test(`local conclusion injection: the ${trigger} trigger, every write through the service store, failed and crashed`, async t => {
    const labels = await writesOf(t, trigger);
    assert.deepEqual(labels, QUICK_LOCAL_WRITES, `the ${trigger} trigger writes the registration of the change, then version 2`);
    for (const [index, label] of labels.entries())
      for (const mode of ["fail", "crash"] as const)
        await t.test(`${mode} before write #${index + 1} (${label})`, sub => localCell(sub, trigger, index, mode, label));
  });
}
