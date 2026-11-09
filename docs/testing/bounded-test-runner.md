# Bounded local test execution

This development-only helper runs explicitly selected, trusted `node:test` files. It is not a research execution limit, provider caller, operating-system sandbox, or scientific validator. It changes no production allowance or workflow rule.

From the project root, choose a **new** output directory whose parent exists:

```powershell
node server/tests/offline-audit/bounded-test-runner.mjs --output-dir .codex-tmp/example-audit-unique --timeout-ms 180000 -- server/tests/v4ControllerAdmissionAudit.test.ts
```

Add `--test-name-pattern "exact or regular-expression pattern"` before `--` to select cases. Test paths must resolve to regular `.test.ts`, `.test.mts`, or `.test.mjs` files inside `server/tests`. Duplicate selections are rejected. The helper uses the installed local TypeScript loader and concurrency 1; it neither installs dependencies nor modifies selected tests.

## Results and safety

- The output directory is created exclusively. Existing directories/files are never overwritten or deleted. `tests.tap` and `result.json` retain the actual exit code, times, selected files, TAP totals, registered-case count and complete-log SHA-256.
- Exit 0 requires registered test cases, actual passes and an unambiguous successful summary. Missing summaries, no matching cases, empty files and files containing only top-level assertions are not accepted as verification. Failures, cancellation and TODO outcomes are nonpassing. Skipped cases remain explicitly counted; they are not coverage.
- A separate process timer bounds a stalled event loop. At the deadline or SIGINT/SIGTERM, only the runner's own launched process tree is targeted. No service-name/process-name search or unrelated process termination is used.
- Process cleanup has its own deadline. If exit cannot be confirmed, the report is nonpassing and contains `remainingOwnedPid`, `childExitConfirmed=false`, `logComplete=false` and `logSha256=null`. Inspect that exact owned process before taking further action; do not mistake an unconfirmed stop for successful cleanup. The output may still be changing.
- A timeout is incomplete verification, not a passed expected-failure result. The runner never retries tests or broadens a selection automatically.
- Tests must supply their own provider/network mocks. This helper accepts trusted development code and is not a sandbox. It never certifies full-suite, real-model, browser, end-to-end or scientific success from a subset.

Seven regression cases exercise summary parsing, actual pass/fail, zero-match and empty-file false greens, CPU-loop termination, failed-termination bounded reporting, and exclusive/path-bounded output/selection handling. The finite child used by the failed-termination test is allowed to exit before its temporary files are removed.
