// Crash and write-failure injection matrix (implementation plan M2 acceptance; standing rule for later
// milestones), manual channel, first stage: waiting for a manual answer survives every crash and write
// failure. Every write of the stage is injected as a failed write and as a crash, then the task is
// reopened as after a restart and driven to delivery (helpers/stageMatrix.ts; split from
// injectionMatrix.test.ts in M4 review so the quick layer runs the three stage matrices in parallel).
import test from "node:test";
import { matrix } from "./helpers/stageMatrix.js";

test("injection matrix: manual channel, first stage", async t => { await matrix(t, "manual", "first"); });
