import assert from "node:assert/strict";
import test from "node:test";
import { resolveCurrentProgramId } from "../src/services/orchestrator.js";

test("a newer accepted rank-1 program supersedes a stale fallback pointer", () => {
  const programs = [
    { id: "revised", rank: 1 },
    { id: "retained-fallback", rank: 2 },
  ];

  assert.equal(resolveCurrentProgramId(programs, "retained-fallback"), "revised");
  assert.equal(resolveCurrentProgramId(programs, "revised"), "revised");
});

test("a rejected rank-1 program leaves the retained fallback selectable", () => {
  const programs = [
    { id: "revised", rank: 1 },
    { id: "retained-fallback", rank: 2 },
  ];

  assert.equal(
    resolveCurrentProgramId(programs, "retained-fallback", ["revised"]),
    "retained-fallback",
  );
});
