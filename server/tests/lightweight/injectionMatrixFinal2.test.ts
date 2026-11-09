// Crash and write-failure injection matrix, API channel, final stage (the commit reaches flow_complete):
// the second half of the writes of the final stage (see injectionMatrixFinal.test.ts and
// helpers/stageMatrix.ts; split in M4 review so the quick layer runs the halves in parallel).
import test from "node:test";
import { matrix } from "./helpers/stageMatrix.js";

test("injection matrix: API channel, final stage (commit reaches flow_complete), writes 2, 4, 6, ...", async t => { await matrix(t, "api", "last", { index: 1, of: 2 }); });
