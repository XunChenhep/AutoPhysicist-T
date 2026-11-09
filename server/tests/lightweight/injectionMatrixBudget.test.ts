// Crash and write-failure injection of the budget (M12a part B; implementation plan M12a acceptance "注入矩阵扩展到预算与用量记录";
// standing rule: every new persistent write joins the matrix). The engine's budget write points, each failed and crashed once
// (helpers/budgetMatrix.ts: control.json and the set-aside meta of exit adjust_budget, the budget snapshot in inputs.json, the
// wrap-up's wrapUpDetail, the endedAt of a call and of a tool operation). The usage invariants are checked after every cell
// (taskFixture.ts assertUsageRecords, part of assertInvariants). M12a part B2 (review of part B1, finding 3; design section 4, risk 1):
// only these two cells per new write point are in the quick layer; the enumeration of every write of the budget scenarios (exit
// adjust_budget from a hard_budget pause of each item, continue_with_limitation over an unreadable control.json: the scenarios of
// file 3 of helpers/recoveryMatrix.ts) is in the V2 layer, v2/injectionMatrixBudget2.v2.ts. The service's budget write points (the
// run configuration's budget values, model-prices.json and its history) are in injectionMatrixM5Service.test.ts.
import test from "node:test";
import { BUDGET_WRITE_POINTS, budgetWritePoint } from "./helpers/budgetMatrix.js";

for (const point of BUDGET_WRITE_POINTS) test(`budget injection: ${point.name}, failed and crashed`, t => budgetWritePoint(t, point));
