# Per-stage checkpoint and offline replay lab

This is a development test facility, not a research back-jump, another scientific stage, or a new web control. The live task remains forward-only. No accepted upstream work, allowance, deadline or original session ID is rewritten. Historical responses can reproduce a mechanical failure; they cannot count as new blind answers or new scientific validation.

## What is preserved

Each immutable manifest binds the exact session-journal prefix through the selected revision, every captured blob-quota claim, all charged payload bytes, and the fully hydrated session hash. Capture and restore use the production stores and their identity checks. Missing payloads, broken chains, changed bytes, unsafe paths and existing restore destinations are refused. Content-addressed objects are shared between manifests to avoid storing the same paper and history repeatedly.

Capture also records the current source release, Git HEAD/status and test-tool hashes when invoked through the CLI. These describe the code available at capture, not necessarily the code that originally produced a historical record. Prepared requests retain their own recorded identities. Restored runs pin their current source/tool hashes and refuse further operations after those change: create a fresh isolated run from the preserved checkpoint to test a fix.

**Historical storage caveat:** blob claims contain no session revision or timestamp. Capturing revision N from a task now at revision M preserves the complete currently charged storage, including later or unreferenced payloads, rather than inventing the quota at N. The scientific state and request counters are those of N. The manifest explicitly records M and this limitation. All archives are operator-only; give a blind author only the exported exact prompt. This is instruction-level isolation, not an operating-system sandbox.

This is **not a complete disaster-recovery backup**: project metadata, UI settings, external execution directories, retrieval-service state, credentials and installed dependencies are not included. Keep the existing full engineering backups as well. Referenced execution files or external side effects require their own preserved fixtures and separately authorized tests.

## Local use

Run from the repository root in PowerShell. No package, launcher or service configuration change is required.

```powershell
node --import ./server/node_modules/tsx/dist/loader.mjs tools/tests/checkpoints/cli.ts help
```

The commands below replace the final `help`. The default lab is `output/checkpoint-lab`, which is ignored by Git. A custom `--lab` must remain below that directory; unit tests may also use explicitly named `v4-checkpoint-test-*` temporary roots. Nothing is mounted into the live service.

| Command | Purpose |
| --- | --- |
| `discover --session ID` | Inspect all journal revisions and identify idle stage boundaries or prepared/failure cases. No writes. |
| `capture --session ID --revision N --label NAME` | Freeze a manifest and its exact bytes. Omit revision for the latest stable record. |
| `verify --checkpoint SHA256` | Verify the archive without dispatching or restoring anything. |
| `create --checkpoint SHA256 --run UNIQUE_NAME` | Restore to a new `runs/UNIQUE_NAME/state` and pin the test environment. |
| `adopt-provider-input --run UNIQUE_NAME --expected-revision N --snapshot-sha256 SHA256` | Explicitly adopt the current provider input admission policy at an eligible paused legacy checkpoint. Does not prepare a request. |
| `adopt-program-amendment --run UNIQUE_NAME --expected-revision N --snapshot-sha256 SHA256` | Explicitly adopt the bounded current-stage program amendment policy before the first Programming Plan request. Does not prepare or execute anything. |
| `prepare --run UNIQUE_NAME` | Export the exact existing prepared request, or prepare only the current stage using the actual controller. |
| `submit --run UNIQUE_NAME --binding REQUEST_JSON --answer ANSWER_TXT --origin historical_replay` | Submit unchanged old answer bytes for mechanical regression. |
| `submit --run UNIQUE_NAME --binding REQUEST_JSON --answer ANSWER_TXT --origin new_blind_answer` | Submit an operator-declared new answer. This label does not prove independence. |
| `inspect --run UNIQUE_NAME` | Read isolated state, operation blockers and the exact revision/snapshot commitment for optional policy adoption. No writes. |

Capture accepts `--source-root PATH` containing `sessions` and `blobs`. This can be a preserved backup or another isolated run's `state` directory; successful or failed replays can therefore become checkpoints too. Source and publication directories cannot overlap. Unpublished `.pending` or unknown journal entries cause capture to refuse the unstable source, not silently discard them.

### Explicit provider input policy adoption

For a legacy checkpoint that is already operator-paused, idle and nonterminal, `inspect` exposes `providerInputAdmission.expectedRevision`, `previousSessionSha256` and `blockingReason`. Copy the exact revision and snapshot hash into `adopt-provider-input`. The hash uses the production compact-aware snapshot commitment, not a hash of raw JSON. The command pins the current `provider-enforced-input-v1` policy and version and calls the production controller's adoption method. A stale revision, changed snapshot, active/prepared request, pending tool, unknown outcome, execution scope or already bound policy is refused. The lab's original single-stage boundary still applies.

Successful adoption adds only the immutable policy receipt and one revision. It does not populate the historical creation-policy field, rewrite previous attempts or artifacts, unpause the operator, change the stop boundary, reset counters, extend deadlines or prepare scientific work. Future requests can use provider-enforced input admission; an old frozen request is never reinterpreted. Request/output limits and transport safeguards remain in force. Run `prepare` separately only when a new request is intended. Repeating the exact original successful adoption commitment is idempotent; a different commitment cannot replace it.

An ineligible checkpoint remains a diagnostic archive. The tool does not add pause/recovery commands to make it eligible, and never silently adopts a policy during `create`, `inspect`, `prepare` or `submit`.

### Explicit program amendment policy adoption

`inspect` exposes a separate `programAmendment` entry containing the policy identity, version, exact revision, compact-aware snapshot commitment and blocking reason. Use those exact values with `adopt-program-amendment`. The command calls the production controller; provider-input adoption neither enables nor substitutes for this policy.

The legacy checkpoint must be operator-paused and idle at Programming Plan, before its first request or accepted output, with no downgrade, terminal result, pending request/tool/command or later program evidence. Stale snapshots, previously bound policies, execution history and expired deadlines are refused. Successful adoption appends one immutable receipt and revision; all original artifacts, prompts, attempts, counters, deadlines and pause state remain unchanged. An exact repeat of the original successful command is idempotent. Old attempts retain their historical policy, while future requests may use the new binding. Neither `create` nor `inspect` implicitly enables this policy.

This adopts the opportunity for one bounded amendment in Program Execution or Computation Review, not a research-stage rewind or additional execution allowance. It does not itself revise code, re-run a program, prepare a provider request or certify science. The offline lab still has no execution adapter and still stops at its original single-stage boundary. Use an independently bound end-to-end harness for execution integration; never transplant this isolated state into a live session.

### Time, allowance and action boundaries

- The injected offline clock defaults to the captured `lastObservedAt`; `create --clock-at UNIX_MS` can test a later time, including expiry. It cannot precede the captured clock. Original deadline fields remain unchanged. An old checkpoint is not thereby renewed in production.
- An accepted idle checkpoint may retain a later `nextEligibleAt`. For a test explicitly intended to start **after that recorded cooldown**, inspect both saved values and create a new run with `--clock-at` set to `max(lastObservedAt, nextEligibleAt)`, recording the choice and reason. A frozen clock otherwise cannot advance through the cooldown. This is not a new default, a deadline extension or a recipe for timing/expiry tests; all original deadlines remain authoritative. Preserve any earlier failed run rather than changing its clock or recovering it as a pass.
- Existing request reservations and stage counters are inherited. Exporting an already prepared request reserves nothing; preparing a new one uses the production budget rules. Rejection and correction also use those rules. Exhaustion is not bypassed.
- One run targets one current stage. After that stage finishes or the cursor moves, another `prepare` is blocked. Capture its result and create another isolated run for the next stage when an adjacent-stage test is intended.
- No HTTP interface, automatic driver, acquisition adapter or execution adapter is installed. The provider is a throwing test double. Pending tools, executable work, active commands, unknown outcomes and recorded-but-unfinalized responses are diagnostic-only: the lab does not recover or repeat their side effects.
- Terminal checkpoints are inspection-only. An existing prepared request is always exported unchanged, but submission requires an already matching single-stage stop boundary and no explicit operator pause. If that boundary was absent when it was prepared, export it for diagnosis and start a fresh replay from the preceding idle checkpoint; do not inject a boundary into an immutable request. This prevents finalization from silently completing downstream mechanical stages or an emergency report. Explicit operator pauses are never undone silently.
- Every adoption, prepare and submit records an intent and result. Adoption records the caller's exact revision/snapshot and pinned policy; prepare/submit retain exact prompt binding and, for submissions, unchanged original response bytes and declared origin. Exclusive run locks prevent this CLI from issuing two operations concurrently. A stale lock is a reason to inspect the interrupted operation, not permission to delete it automatically.
- Checksums detect accidental mutation; they are not signatures or tamper-proof security against an operator who controls the same filesystem. Do not run untrusted code against this lab.

## Default development procedure

1. Capture a stable **before-stage boundary**, including source/tool identities; preserve a separately prepared request if reproducing a prompt-specific bug.
2. Give a fresh author only the complete exported prompt. The operator does not rewrite the answer or reveal later archive payloads.
3. Save the original answer, submit once, and preserve the **accepted or failed stage checkpoint**. Keep failures as evidence.
4. Fix only the general engine/prompt defect. Create another isolated run from the last valid checkpoint under the new code. Do not edit an old replay or reset its counters.
5. Test that stage, then its adjacent-stage connection. Record historical replay separately from fresh blind answers, scientific review and real-provider measurements.
6. Periodically run a true start-to-finish test. Local checkpoint regressions do not cover initialization, real acquisition, real transport, UI/PDF rendering or long-chain resource interactions.

Capture is an explicit operator action, not a new live-service hook. Use it at every stable stage boundary during development; the CLI never silently adds work to a production run.

## Verification commands

```powershell
node --import ./server/node_modules/tsx/dist/loader.mjs --test tools/tests/checkpoints/storage.test.ts tools/tests/checkpoints/runner.test.ts
.\node_modules\.bin\tsc.cmd -p tools/tests/checkpoints/tsconfig.json
.\node_modules\.bin\eslint.cmd tools/tests/checkpoints
node tools/release-contract.mjs --check-build
```

The lab lives under `tools/tests/`, already excluded from the production release scan. Changes limited to this lab and these documentation files do not require restarting the user's working website. Do not change that exclusion or put production functionality here merely to avoid the release guard.
