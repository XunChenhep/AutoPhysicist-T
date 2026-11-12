// Crash and write-failure injection matrix (implementation plan M2 acceptance; standing rule for later
// milestones), API channel, final stage: the commit reaches flow_complete. Every write of the stage is
// injected as a failed write and as a crash, then the task is reopened as after a restart and driven to
// delivery (helpers/stageMatrix.ts). Split from injectionMatrix.test.ts in M4 review so the quick layer
// runs the stage matrices in parallel: this file takes writes 1, 3, 5, ... of the final stage,
// injectionMatrixFinal2.test.ts writes 2, 4, 6, ...
import test from "node:test";
import { matrix } from "./helpers/stageMatrix.js";

test("injection matrix: API channel, final stage (commit reaches flow_complete), writes 1, 3, 5, ...", async t => { await matrix(t, "api", "last", { index: 0, of: 2 }); });
