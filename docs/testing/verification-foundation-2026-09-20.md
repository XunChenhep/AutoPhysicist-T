# Verification foundation checkpoint — 2026-09-20

This continues the preserved `baseline/2026-09-20-audit-gate` checkpoint (`435a3f528160297fb82bbad8f30eaf9d28b341e9`). Changes are limited to development tests/helpers and their documentation. No production workflow, validator, budget, UI, scientific result, existing research session or provider configuration was edited. No DeepSeek/retrieval request or service restart was performed.

## Delivered

1. **Native Source/Literature protocol coverage.** The offline harness now supports all 23 API-author stages; Reference Intake and Program Execution remain local steps. A tiny synthetic TeX source is packaged/read with production functions. Source's own six-section framing is tested, rather than incorrectly imposing the research envelope. Literature has an explicitly limited, no-retrieval scenario.
2. **Real controller admission tests.** Five isolated tests use the actual public creation route handler, controller and disk store. They cover local intake, rejected Digest plus one format correction, restart persistence, stale bindings, duplicate submissions, allowance exhaustion with honest forward degradation, scientific nonpass, and a protocol-valid but controller-invalid empty Final Report. Late-stage prerequisites are explicitly injected synthetic state, not an executed upstream workflow.
3. **Bounded test execution.** A selected-file runner preserves logs and machine verdicts, detects zero-test false greens, stops only its owned process tree, and reports cleanup failure rather than waiting indefinitely or inventing a successful stop.
4. **Independent cross-review.** Source and controller changes were reviewed by the other implementation agent. The diagnostic agent reviewed the runner. Two runner defects found during review (termination refusal could wait indefinitely; an empty file could be counted as a passing file test) were fixed and retained as regression cases. These were new test-tool defects, not changes to scientific acceptance rules.

See [offline protocol scope](offline-audit.md), [controller scope](controller-admission-audit.md), and [bounded execution](bounded-test-runner.md).

## Verification actually completed

| Check | Result |
| --- | --- |
| Combined audit harness / controller / bounded runner | 60 passed, 0 failed/skipped; 15.465 s; external limit 180 s |
| Six existing Source/Literature/correction/recovery test files | 81 passed, 0 failed/skipped; 17.105 s; external limit 180 s |
| Two isolated slow full-text integration cases | Each passed naturally inside its own 180 s limit |
| Server and audit-test TypeScript | Passed |
| ESLint for all changed test/helper code | Passed |
| Prompt catalogue and workflow documentation | Passed |
| Source release verification | Passed; unchanged `dec1e6fa779ab6ffb14987f5332e39b6efe1088bf38a640408bd2c8bc3e00229` |
| Built-release verification | **Failed: pre-existing stale frontend/backend build snapshot; not rebuilt this round** |
| Entire server suite | Not rerun; previous bounded full-suite attempt remains incomplete |

The two suite reports and exact selected file lists are retained in ignored local directories `.codex-tmp/verification-foundation-20260920-combined` and `.codex-tmp/verification-foundation-20260920-regression`. Their complete TAP SHA-256 values are respectively:

```text
5f5f7afdec5a6ab3ec9f6dc87b38e7faa6da7333d4fe6c842d90d07488e0266f
ffd3b97f2f97080fcf26d59d0cf793a254a2fcd762a5b8bda3ab3b3afe08dcbe
```

These are current local execution evidence, not claims that ignored logs ship in Git or that a new machine has been tested. The original private backup and earlier Git bundle remain unchanged.

## Slow-test diagnosis, not a production optimization

Two cases in `v4FullTextToolRuntime.test.ts` were profiled separately on Windows/Node v24.16.0 with injected HTTP/model responses and concurrency 1:

| Case | Test / wall time | Main-thread idle samples | Storage-related stack samples |
| --- | --- | --- | --- |
| Durable claim, evidence admission, counted artifact-access continuation | 61.452 / 62.000 s | 42.898 s | 13.831 s |
| Soft-band acquisition/counting reading, no false failed download | 68.838 / 69.388 s | 45.148 s | 14.900 s |

Both exited normally. There is no deadlock evidence from these cases. The earlier broad-run durable case took 115.317 s; different concurrency/load and profiling mean this is not a controlled speedup result.

Repeated revision-chain reads (`sessionStore.ts`), ancestor/claim/blob checks (`blobStore.ts`) and full historical hydration (`compactSessionStore.ts`), multiplied by each test's repeated Source-to-Data setup, are the stronger optimization lead. Encoding sampled only 0.141 / 2.954 s. An earlier tentative CPU-bound-encoder interpretation was rejected by the finished profiles. Main-thread idle time cannot be assigned to individual asynchronous I/O calls by CPU sampling; exact I/O counts/timing are still needed before a causal performance claim.

Raw profiles, result JSON and diagnostic notes are retained locally in `.codex-tmp/diagnostics-slow-test-20260920-163846`. Do not remove hash, path, immutable-record or cross-process checks for speed. A future test-fixture optimization should retain a complete integration case and label checkpoint-based branch tests honestly; production optimization needs operation-level measurements and adversarial integrity tests first.

## What this does not establish

- The 23 protocol packets are independent synthetic scenarios, not 23 connected accepted stages.
- Only named controller paths are covered. The quota-exhaustion test proves forward movement to Ledger, not completion of every later stage.
- Request reservations are not measured model calls, tokens or charges.
- A route-handler test is not a browser/HTTP middleware or release-guard test; plain-store restart is not compact recovery, concurrency or disk-fault coverage.
- No blind-model/operator live run, weak-model success rate, full scientific audit, PDF quality or journal-level candidacy has been established by this checkpoint.

## Next bounded step

1. Inspect current service/research state and identify an idle boundary. Rebuild from this preserved baseline, then use the standard launcher and verify frontend/backend/source identity before any actual workflow run. Stale built artifacts are a launch-readiness gap, not evidence that these test-only edits changed production source.
2. Run one bounded blind-author/operator test from Reference Intake through Literature Survey. Give the author only the frozen request/context; the operator uses public controls and does not fix the author's answer. An independent reviewer checks prompt discoverability, admission facts and scientific labels after the step.
3. Save every attempt/binding, actual call/token data if available, technical/scientific outcome and required intervention. A scientific failure may be an honest protocol success, never a fabricated pass. Reproduce a discovered engine defect before a general patch; do not manually rewrite generated results.
4. Only then expand connected-stage and difficult recovery branches. Separate flow reliability, scientific validity and publication potential in every report.
