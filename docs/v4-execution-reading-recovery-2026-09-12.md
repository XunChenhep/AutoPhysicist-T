# v4.1.7 — uncontracted execution-output reading compatibility

Scope: repair the reading layer in `E:\示例\autophysicistv4`, without changing the original English UI, machine workflow, model capacity, allowances, execution scanner or accepted scientific records. No new scientific task, program run or model call is part of this maintenance.

## Observed case

Task `v4-ec0e6239-b70c-4172-8b27-4eafa18e9bbf` is paused at revision 117 in Program Execution, not closed. Eighteen stages are accepted and 20 requests have been used. `run-1` completed with exit code 0 and a confirmed process exit. The receipt contains all 13 contracted outputs plus an 86,466-byte `.engine/fontlist-v3.11.0.json` cache with `outputId: null`. All 14 archived files match their immutable sizes and hashes.

Execution receipts explicitly allow null output identities for uncontracted files. The reading layer instead treated one null as a hash error and multiple nulls as duplicate output identities. This is a transport classification defect; it does not establish a scientific defect or invalidate the completed calculation.

## Minimal repair

- Only nonempty string output identities participate in duplicate-identity checks. Exact null denotes an uncontracted file; absent, numeric, object, empty or whitespace-only identities remain invalid.
- Every supplied complete text, including uncontracted and empty text, retains exact SHA-256 and byte-length validation. Absent text for binary files does not create an invented text read.
- Uncontracted files are not contracted-output reading units, but remain in the original receipt and the complete context projection. They still occupy actual context bytes. No file is silently dropped, no evidence hash is rewritten, and no scientific summary or positive claim is synthesized locally.
- Execution inventory is unchanged. Directory traversal, link checks, output safety limits, the reserved `.engine` namespace and archive capture retain their existing behavior.
- Existing prepared requests and recorded reading identities remain unchanged. Fixing an unprepared request does not consume a model call, reset an allowance, repeat a computation or accept Program Execution/Computation Review.

## Verification and handoff

Verification and safe deployment are complete. Full `npm run verify` passed, including 3,524 passing backend tests, zero failures and 40 existing environment/fixture skips; all 11 new regression cases passed. The exact revision-117 input fails under the old preparation logic and passes under the repaired logic without any model call or journal write. Detailed evidence is recorded in `output/execution-reading-recovery-2026-09-12/verification.md`.

The normal launcher restarted only the v4 frontend and backend. Post-restart checks preserve all 33 scientific sessions and execution journals, all 35 project metadata/claim snapshots, and the affected run's 14 archived output hashes. Two fresh browser contexts load the original UI with matching release identity, no JavaScript errors and no attempted writes. The banner still contains exactly the saved pre-repair pause reason; passive loading deliberately does not erase history. The original controls' explicit Continue path clears the saved project error as part of normal resumption. No scientific resumption was performed during maintenance.

Claude can now resume the existing task through the normal controls, finish the Program Execution result handoff, and continue to independent Computation Review. Do not create a replacement task, rerun `run-1`, edit its receipts or relax the frozen scientific criteria to make adverse results pass. The reported Maxwell and curvature-stability failures remain unreviewed scientific findings, not mechanical failures to erase. Engineering readiness is not journal-level readiness.
