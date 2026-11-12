// Crash and write-failure injection matrix (implementation plan M2 acceptance; standing rule for later
// milestones: every new persistent write joins the matrix), API channel, first stage. Every write of the
// stage is injected as a failed write and as a crash, then the task is reopened as after a restart and
// driven to delivery (helpers/stageMatrix.ts). The API final stage and the manual channel are in
// injectionMatrixFinal.test.ts and injectionMatrixManual.test.ts (split in three so the quick layer runs
// them in parallel; M4 review); restart recovery and the exits that write are in injectionMatrixRecovery.test.ts.
import test from "node:test";
import { matrix } from "./helpers/stageMatrix.js";

test("injection matrix: API channel, first stage", async t => { await matrix(t, "api", "first"); });
