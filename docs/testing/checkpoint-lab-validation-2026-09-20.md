# Checkpoint lab validation — 2026-09-20

## Scope

Implemented [the per-stage offline checkpoint lab](checkpoint-lab.md) as development-only tooling under `tools/tests/checkpoints/`. No production workflow, schema, scientific output, allowance, model binding, webpage or launcher was edited. No live task was resumed or created. The production source/build release remains `1f0334d03df695e101fec5c39cc062b2ba75bd786a821a865ece3e78606aff89`.

The original research session is `v4-2299842a-92bd-4656-aab9-41339cabd47f`. Its preserved checkpoint is revision **54**, paused after accepted Research Contract, with Data-Need Check **not started / zero requests**, total request reservations **7**, no active attempt, command or workspace tool, and explicit operator pause retained.

## Implementation and review

The archive preserves exact journal prefixes, blob claims, charged payloads and hydrated-state hashes. Copies share content-addressed archive objects but are restored as independent files, never hardlinks to the original source. The actual production stores validate identity/history; the actual controller and manual research protocol perform offline replay. Request counters and deadline fields are inherited, with an explicitly labeled historical test clock. Source/tool versions and raw prompt/answer bindings are recorded.

Independent storage and runner-test work ran alongside implementation. Read-only review caught two test-facility gaps before the final demonstration:

1. A frozen prepared request without an existing single-stage boundary could finalize further mechanical stages. Such requests now remain export/diagnosis-only; restart a test from the preceding idle checkpoint instead of injecting a boundary into an active request.
2. A request explicitly operator-paused would merely record its submitted response without finalizing. The lab now refuses that submission up front and explains the diagnostic-only state.

These are guard corrections to the new test facility, not evidence that the earlier research answers were changed. Later tool acquisition, program execution, unknown outcomes and unfinished commands remain deliberately outside automatic replay. The lab installs no external transport or side-effect adapter.

## Verification

- Storage tests: **15 passed**, no failures/skips, covering exact restore, deduplication, historical quota disclosure, missing/corrupt blobs, hash and identity chains, source changing during capture, path/junction/size protections and same-lab recapture.
- Runner tests: **31 passed**, no failures/skips, covering real-controller preparation/submission, inherited usage and deadlines, frozen exports, rejected/stale/cross-run submissions, raw failed answers, bounded corrections/exhaustion, code binding, locks, expiry and diagnostic-only states. Each fixture checks its original session and blobs remain byte-identical, and records zero provider, execution and retrieval calls.
- Dedicated strict TypeScript checking and ESLint passed.
- `npm run check` passed, including release checks, 53 release regressions, 2 environment-contract tests, 49 runtime-policy tests, prompt/workflow freshness, full lint and frontend/backend type checks.
- `node tools/release-contract.mjs --check-build` passed against the unchanged 330-file production release.
- This turn did **not** rerun the complete roughly 5,000-case server suite, rebuild, restart services, test UI/PDF actions, or use a real provider. The changes are confined to tests and documentation. Earlier broad checks are not represented as new runs.

The final targeted test log is `.codex-tmp/checkpoint-lab-20260920/tests-final.log`. The demonstration source is `.codex-tmp/checkpoint-lab-20260920/demonstrate.ts`. Private results and hashes are under `output/checkpoint-lab/stage-baseline-20260920/audit/`.

## Real-record demonstration

Eight stage boundaries were captured and verified:

| Accepted stage | Captured revision | Next cursor |
| --- | --- | --- |
| Reference Intake | 3 | Source Digest |
| Source Digest | 7 | Source Formula Ledger |
| Source Formula Ledger | 11 | Literature Survey |
| Literature Survey | 16 | Idea Generation |
| Idea Generation | 39 | Novelty Context Check |
| Novelty Context Check | 45 | Idea Confirmation |
| Idea Confirmation | 49 | Research Contract |
| Research Contract | 54 | Data-Need Check |

The labels mean recorded stage acceptance, not that every scientific assessment passed or every gap was resolved. The historical Literature checkpoint does not include the later operator-supplied evidence in its scientific state. All historical captures disclose that their complete blob-quota chain was observed at revision 54; later payloads are operator-only storage evidence and must not be given to blind authors.

An additional prepared-request checkpoint preserves revision 51. The lab exported its exact **403,416-byte** Contract request, SHA-256 `3b6ef04248275a48d9d885875857ca7968174c02471641c90521cae2a0ee59c3`, without another reservation or journal change. Its lack of a pre-existing stop boundary correctly blocked submission.

A separate replay restored revision 49, set the current-stage boundary through the production controller, and prepared a fresh Contract request. It submitted the unchanged historical answer, SHA-256 `970e40c8c3879f4bffd1806ddb670d04076875ebc3fd047f6da51f0186f49bf2`. The result was accepted; reservations went **6 → 7**, and Data-Need Check remained at **zero requests**. Another prepare correctly refused to cross the stage boundary. This is **mechanical regression only**, not another blind-author pass or new scientific certification. Its result was itself captured and restored to verify checkpoint chaining.

A third isolated replay restored revision 54 and prepared Data-Need Check: **325,964 prompt bytes**, one inherited-budget reservation (**7 → 8**), no answer submitted. This verifies the handoff can be prepared in a copy; it does not mean the live Data phase ran or passed.

The archive contains 150 distinct payload objects totaling **6,302,789 bytes**, including the replay-result objects. The first nine manifests would reference 45,480,397 payload bytes if stored independently. Restored working copies consume additional disk space; these figures are not total lab usage.

The before/after checks confirm all **71** live-session latest-record hashes remain identical, and every original target-session journal/blob byte remains identical. The target remains at revision 54. External model calls, retrieval requests and program executions from this demonstration are all **zero**. No scientific answer was authored or edited in this turn.

## Next use

Continue the same formal task through Data & Derivation with the already agreed blind-author/operator/reviewer separation, saving each stable boundary. When a general flow defect appears, preserve the failure, test the fix in a fresh isolated replay, then verify the adjacent-stage connection. Real external acquisition, execution recovery, real-model robustness, scientific validity and journal readiness still require their own tests. Do not substitute checkpoint reuse for periodic complete runs.
