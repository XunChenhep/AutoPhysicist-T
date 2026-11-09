# Maintenance preservation baseline — 2026-09-20

## Scope

This checkpoint preserves the received implementation before new research or
workflow fixes. Production scientific logic, fixed model capacities, allowances,
UI, saved research records and running services are unchanged. No provider call
or research progression was requested by this maintenance step.

## Original-state preservation

- Local baseline commit: `6a5fd20` (789 source/configuration/test/document files).
- Local tag: `baseline/2026-09-20-handover`.
- No Git remote is configured; nothing was uploaded.
- Original production release:
  `dec1e6fa779ab6ffb14987f5332e39b6efe1088bf38a640408bd2c8bc3e00229`.
- Private backup on the current workstation:
  `F:/workspace-lab/backups/autophysicistv4/20260920-1625`.
- Manifest: `manifest.json`; completion certificate: `VERIFIED.json`.
- Manifest SHA-256:
  `58792b66b1ed6485f09329eb2352f3e0faee12983176f49dd514f28a3a30fc6e`.
- Verified: **63,786 files / 5,712,293,841 bytes**. Each copied file was compared
  with the original by SHA-256; the source file inventory was checked again.

The private backup covers the project (including research/runtime data and built
outputs), the entire former Claude scratchpad, workflow scripts, and the received
handover. Installed dependencies, virtual environments and Git internals were
excluded; originals remain untouched. Historical scratchpad junctions into the
project are recorded in the manifest instead of followed recursively. Two early
inventory-only attempts are retained without a VERIFIED certificate and must
not be used as certified backups.

**The backup may contain credentials and personal/research data. Never commit or
publish it.** A separate drive letter is not evidence of an off-device backup.
Future public release needs its own security review.

Git contains explicit source-package paths, not runtime state. Local
`.git/info/exclude` additionally protects build-info files, `data/settings.json`
and alternative `data/models.json.*` backups. These local exclusions are not
portable; before changing tracked ignore rules, perform the normal coordinated
release preparation. The historical unused `server/pnpm-lock.yaml` and
`server/pnpm-workspace.yaml` remain untouched and backed up, but are not part of
the active npm build baseline. All active npm lockfiles are committed.

## Recovery exercise

Recovered 10,625 files into a separate, new directory:
`F:/workspace-lab/backups/autophysicistv4/restore-check-20260920`.

- All restored files match the private manifest.
- Restored release fingerprint and generated workflow documentation pass checks.
- Prompt catalogue passes after copying the already-installed TypeScript package
  into the isolated recovery directory. The initial missing-dependency failure
  remains in `restore-check.json`; the successful follow-up is separately saved.
- The real session/blob readers hydrate the preserved closed session
  `v4-75d8565c-3c06-75fe-5225-ac838c7331f2` at revision 97: 45 artifacts and
  22 attempts, with journal and blob integrity checks.
- `restore-followup.json` records the successful read-only recovery check.

This is a source/data recovery exercise, **not** a clean-machine dependency
installation, service startup, full environment backup or scientific revalidation.
Restore into a fresh directory. Do not overwrite the active project or execute
historical scratchpad scripts whose paths may still point to the live project.

## Known baseline qualifications

- Source release, prompt catalogue and workflow documentation checks pass.
- Built frontend/backend consistency check fails: historical build output is
  stale. The current development services report the original source release.
  No rebuild or service restart is performed as part of this checkpoint.
- The handover's 4,867-pass claim did not mean an all-green suite: it also recorded
  one failing main-suite test. Fresh verification results are recorded separately
  below, retaining nonzero exit codes rather than hiding known failures.
- Historical audit harness assets are preserved under [archive](archive/README.md).
  Their old success exit code did not prove successful decoding/validation, and
  their policy set was not complete production coverage.

The new [multi-agent agreement](multi-agent-validation.md) defines role isolation,
single-writer operation, failure handling and separate engineering/science metrics.
Actual multi-agent research and real-provider runs have **not** started.

## Fresh checks

Fresh baseline verification is recorded under the private
`baseline-checks-20260920` directory. The original committed test-file list was
used so new harness tests could not silently redefine this baseline.

| Check | Result |
| --- | --- |
| Production source release fingerprint | Passed; original release unchanged |
| Generated prompt catalogue and workflow documentation | Passed |
| Server TypeScript check | Passed |
| Original arXiv-spacing module-mock preflight | 6 passed |
| Original 358-file server suite | **Incomplete**; stopped only this maintenance-owned process tree after 604.8 seconds |
| New offline audit harness tests | **33 passed**, 0 failed, 0 skipped; rerun by the coordinator |
| New audit tool TypeScript check | Passed |
| New audit tool ESLint | Passed |
| Built release consistency | Existing stale build, not repaired in this checkpoint |

The full-suite process returned `4294967295` after the explicit bounded stop;
the runner returned nonzero and `allPassed=false`. This is not a completed
all-green run, nor evidence that a particular scientific stage deadlocked.
Two test suites already running before this maintenance turn were not stopped.
Several large-context tests completed in 40-72 seconds, demonstrating progress.
Next isolate `v4FullTextToolRuntime.test.ts` with a test-name filter, one worker
and an external process deadline; profile before changing encoding or recovery.
The historical XeLaTeX failure remains unverified by a completed fresh full run.

## First trustworthy-gate improvement

The maintained [offline audit tool](offline-audit.md) lives in `server/tests`,
with explicit scope, typed reports, genuine nonzero failures, no fixed temporary
runner injection, no overwrite of existing files, common-network dispatch
blocking, and hashes of the prompt, source/fixture, protocol and actual answer.
It uses all 13 current creation policy bindings, compared against a request from
the public session-creation/controller path in a local no-provider test.

An independent review caught a critical reporting overclaim before integration:
protocol validation can accept an empty Final Report closure that the real
controller rejects. Reports now say `protocol_accepted`,
`controllerAcceptance=not_tested` and
`gateScope=prepare_decode_protocol_validate_only`. That counterexample is a
regression test. The tool therefore does **not** claim real stage admission.

Current scope is 20 synthetic initial author requests. Source/Literature,
controller admission/durable transitions, correction/tool follow-up, exhausted
allowances, actual execution, figures and real providers still need subsequent
coverage. No fresh research task or API validation was started.

## Next bounded work package

1. Give slow existing tests an external bounded diagnostic run; record actual
   hotspots before optimizing production code.
2. Add Source/Literature and actual controller-admission/state-transition
   coverage, including correction and tool-follow-up branches.
3. Resolve confirmed protocol/instruction blockers with reproducing tests.
4. Coordinate build and standard-launcher startup at a safe checkpoint, freeze
   the release, and run one blind-API/operator experiment before real DeepSeek.
