# Offline controller admission audit

This suite closes selected gaps between **protocol validation** and **actual controller admission**. It does not change production code, policies, quotas, historical sessions, scientific results, or the user interface.

## Execution boundary

- Creation invokes the actual `/manual-research/sessions` public route handler with a synthetic TeX upload and fixed manual model capacity. It does not open an HTTP socket, so HTTP middleware, browser release guards and workspace UI are not covered.
- The actual `V4Controller.command`, `submitManual`, `manualResearchProtocol`, and on-disk `V4SessionStore` perform request preparation, decoding, validation, acceptance/rejection, request accounting and durable transitions.
- All current creation policy bindings are compared with the maintained current-policy helper. This does not copy validator rules or substitute a second validator.
- Source tests use normal local intake and actual manual submissions. Idea/Final tests explicitly inject synthetic prerequisite stage state into their newly created temporary store. These upstream stages were **not executed**, and their fixtures are not scientific evidence or an end-to-end run.
- The provider throws on every dispatch. Common network entry points throw and attempts are asserted to remain zero. This is accidental-dispatch prevention, not an operating-system sandbox. No production entry point, workspace configuration, credentials, live retrieval or research program is loaded or executed.
- Every controller is disposed before teardown. Cleanup validates the resolved absolute temporary directory and its audit-specific prefix. Existing workspace/session paths are never used.

## Covered boundaries

1. Current public creation, mechanical Source Intake, malformed Digest rejection, a real same-stage format correction, and accepted corrected Digest. Earlier artifacts and the exact rejected answer remain unchanged; the correction consumes its real allowance.
2. Restart with a waiting request: prepared identity and prompt stay unchanged, repeated controls do not reserve again, stale response bindings do not mutate the journal, and duplicate accepted submissions do not charge or append twice. A changed answer cannot replace the accepted artifact.
3. Exhausted Digest format allowance: rejected answers remain retained, no Digest is fabricated, and the cursor moves forward with a technical downgrade rather than prematurely terminalizing.
4. Injected Final Report: an empty scientific closure passes the real protocol-only validator but the actual controller rejects its missing report body. No final report or terminal state is falsely persisted.
5. Injected Idea Generation: an honest scientific nonpass is accepted as an answer, retained as adverse evidence, and moves forward without being relabeled a scientific pass or generating a fictitious candidate board.

Passing these tests means these named offline controller/store behaviors worked. It does not mean all 25 stages ran, all scientific reviews passed, the UI/PDF works, a real weak model succeeds, or a manuscript is journal-level.

## Running

From the project root, use the installed local runtime and an external process deadline:

```powershell
node server/tests/offline-audit/bounded-test-runner.mjs --output-dir .codex-tmp/controller-audit-unique --timeout-ms 45000 -- server/tests/v4ControllerAdmissionAudit.test.ts
```

Each test has a 20-second test timeout; the runner adds an outer process deadline for an event-loop stall. The example output directory must not exist and its parent must exist. See [bounded execution](bounded-test-runner.md). Do not run the full server suite as part of this narrow audit.

## Verification record (2026-09-20)

- Five targeted tests passed, zero failed/skipped, approximately 2.6 seconds inside a 45-second outer process deadline.
- Targeted ESLint passed for the two new TypeScript files.
- Strict TypeScript checking passed for both files and their imported dependencies using the server compiler options with `noEmit` and without the production-only `rootDir`/`outDir` restriction.
- These checks did not run the full suite, rebuild/restart services, or admit any real research/model request.
- An initial test assumption that explicit Pause must be a byte-for-byte no-op was corrected: Pause legitimately persists operator intent. The test instead verifies unchanged prepared request, evidence and request count, followed by explicit Continue. A synthetic Idea fixture was also given the required Source identity receipt; this was a fixture repair, not a production bug fix.

## Not covered yet

Real provider HTTP failures and usage accounting; automatic-provider control; browser/release middleware; concurrent controllers; mid-commit disk faults; compact-store blob recovery; tool and reading follow-ups; large-context preflight and recovery; Source/Literature end-to-end; local execution; full late-stage acceptance; manuscript/PDF output; actual independent science review. Existing separate tests may cover some of these, but this suite does not claim their coverage.
