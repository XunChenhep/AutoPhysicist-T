// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts"). M13a part D (implementation plan M13a
// acceptance "注入矩阵扩展到…本地结论版本"; design V6, Part D tests; decision D32): the three triggers of a new version of the local part
// of the Final Report (helpers/localConclusion.ts: a user edit of the research note, a regenerate of a reading version, the startup scan,
// each after a change made outside the application was planted) with every write of the trigger failed and crashed: the writes of the
// service's store (the registration of the change, decision D6, and version 2: the file, its line, its activity entry), and also the
// engine's (the edit's version files, records and the research note) and the PDF queue's (the regenerated attempt). After a restart of
// the service each cell has exactly versions 1 and 2 with their bytes and nothing else in final/, version 1 unchanged, the change made
// outside registered once and listed, the edit listed when it was registered, the Final Report's files and the run state unchanged, and
// no model call. The quick layer has the service store's writes (injectionMatrixLocalConclusion.test.ts). No network, no model call.
import test from "node:test";
import { localCell, triggerWrites, type LocalTrigger } from "../helpers/localConclusion.js";

for (const trigger of ["edit", "pdf", "startup"] as LocalTrigger[]) {
  test(`local conclusion injection matrix (V2): the ${trigger} trigger, every write of every store`, async t => {
    const labels = await triggerWrites(t, trigger, "all");
    for (const [index, label] of labels.entries())
      for (const mode of ["fail", "crash"] as const)
        await t.test(`${mode} before write #${index + 1} (${label})`, sub => localCell(sub, trigger, index, mode, label, "all"));
  });
}
