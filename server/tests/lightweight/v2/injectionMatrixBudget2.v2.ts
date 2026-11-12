// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts"). M12a part B2 (review of part B1,
// finding 3; design section 4, risks 1 and 2; acceptance A7): every write of the budget scenarios, each failed and crashed (the
// exit matrix of helpers/recoveryMatrix.ts, the scenarios of file 3): exit adjust_budget from a hard_budget pause of each budget
// item (requests, with a call prepared before the budget was lowered and set aside; cost and time, paused at the gate before
// anything was prepared), and continue_with_limitation over an unreadable control.json, whose replacement states a hard request
// budget of the requests sent so far (decision D17). After each cell the task is reopened as after a restart and driven to the
// first delivery with the exits a user would choose (a pause still at the hard budget is left by the same exit again); the usage
// invariants of taskFixture.ts assertInvariants hold throughout. In the V2 layer because the enumeration re-runs the template for
// every write (about 20 s alone); the new write points themselves have their two cells (failed, crashed) in the quick layer
// (injectionMatrixBudget.test.ts, and the service's in injectionMatrixM5Service.test.ts). No network, no model call.
import test from "node:test";
import { exitMatrix, exitScenarioNames } from "../helpers/recoveryMatrix.js";

for (const name of exitScenarioNames(3)) test(`budget injection matrix (V2): exit ${name}`, exitMatrix(name));
