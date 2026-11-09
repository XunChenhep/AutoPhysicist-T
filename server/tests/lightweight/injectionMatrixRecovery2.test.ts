// Crash and write-failure injection matrix, part two, second half of the exits that write (see
// injectionMatrixRecovery.test.ts and helpers/recoveryMatrix.ts; split in the M5 review so the quick layer
// runs the two halves in parallel).
import test from "node:test";
import { exitMatrix, exitScenarioNames } from "./helpers/recoveryMatrix.js";

for (const name of exitScenarioNames(2)) test(`injection matrix: exit ${name}`, exitMatrix(name));
