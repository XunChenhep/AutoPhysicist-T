# Original workspace restoration — engineering checkpoint

Date: 2026-09-08. Project: AutoPhysicist v4. This record concerns software behavior, not a new scientific run or publication acceptance.

## Governing decision

The original English App, its three-column layout and workflow navigator are retained. They connect to the v4 forward controller through an explicit compatibility adapter; no original-looking control may silently call the v3 scientific engine. The user explicitly retained v4 forward-only routing and accepted-evidence freezing. Upstream reruns and accepted-source deletion are therefore intentionally not restored. Draft-file removal and recoverable project archiving remain available.

## Restored operations

| Area | Current behavior |
| --- | --- |
| Project management | New draft, title, authors, source uploads, draft-file removal and recoverable archive. Draft creation makes no model call. |
| Source intake | Explicit arXiv ID acquisition with retained source/HTTP receipts, or supplied source files. No invented successful acquisition. |
| Model and composer | Actual selected registry transport; complete user instructions admitted before future preparation; exact saved request and raw response receipts. |
| Workflow controls | One-step turns, bounded Auto, pause/resume/stop; refresh and restart do not start work. Existing spent allowances survive recovery. |
| Literature | Explicit user queries, plus optional API-authored queries at Literature Survey, Novelty Context Check and Journal-Fit Review when External Data Acquisition is On. |
| Evidence | Immutable separately admitted operator/engine provenance; pending requests cannot silently gain new evidence or permissions. |
| Execution | Explicit existing interpreter/output-workspace configuration; separate exact-scope approval; pinned execution journal and allowance. No automatic package installation. |
| Documents | Exact accepted JSON at every stage; explicit local PDF/TeX/text rendering. Source Digest/Ledger retain their specialized safe math renderer. |
| Release consistency | Shared fixed capacity, independent frontend/backend release identities, guarded writes, source freshness checks, portable hashes and locked CI builds. |

Auto and External Data Acquisition default to Off for new v4 drafts. Manual tools remain available. No numerical-data acquisition completeness or autonomous arbitrary-code safety is implied by restoring the external-data switch.

## Bounded external calls and recovery

Automatic model dispatch claims the exact attempt before network access. Raw HTTP bytes are durably saved before decoding or scientific validation. A restart can replay a saved answer or honestly record an unknown outcome, but cannot resend the same claim. Model switches and request cancellation are checked before dispatch, including asynchronous preparation races. The HTTP deadline is independent of the 24-hour manual handoff allowance and uses the canonical request timeout (35 minutes by default), capped by the saved attempt deadline. Deadline expiry does not renew allowances or automatically retry.

An optional `v4-workspace-tool-request-v1` is operational, not a scientific result. It must match the exact stage, prepared input and engine-observed permission artifact. The planning model call consumes its existing reservation. A durable pending-tool barrier prevents direct Continue from bypassing the retrieval receipt. The subsequent author call uses the existing artifact-access allowance, not a new budget.

Each retrieval operation allows at most two exact arXiv/INSPIRE queries and ten results per query, with at most four operations per task. Claims precede HTTP; full recorded outcomes precede individual evidence admission. Partial local admission can be recovered from saved bytes. An orphan claim is not redispatched. Permission revocation, cancellation, failure, unknown outcome and exhausted allowance are explicitly recorded. Search metadata/abstracts are never relabeled as full text or exhaustive novelty evidence.

## Fixed model capacity

`shared/model-capacity.mjs` is the single policy: 1,000,000 total context tokens, 384,000 maximum output tokens, 32,000 safety tokens; at most 584,000 input tokens. Transport envelopes are 8 MiB for a model response and 64 MiB for HTTP JSON. Every registry model uses the same policy. Historical prepared requests retain their exact bytes and prior receipts; explicit adoption affects future preparation only.

These configured limits do not prove that an external provider accepts them. Provider-reported usage is distinguished from measured/billed cost; absent usage remains unknown. No hidden model/capacity fallback is used.

## Publishing and moving the project

Publish matching source, both lockfiles, workflow definition, shared policy and generated release snapshots together. Keep credentials, `.env`, `app-data`, research outputs and local environments out of a source-only repository. `.gitignore` is a safeguard, not a secret scanner for files already tracked elsewhere. A future initial upload still requires inspecting the exact staged files.

Use `npm ci`, `npm --prefix server ci`, then `npm run verify` on a clean checkout. Intentional source changes require prompt/document generation and `npm run release:prepare` before verification and commit. CI is configured for Windows and Linux; local verification is not a claim that hosted CI has run.

The browser and compiled backend carry separate baked release identities. Startup checks source/workflow/capacity agreement; stale browser mutations fail before reaching state-changing handlers. Read-only health checks remain available. An old owned service is preserved and reported, not silently replaced during a research call. Adopt a change by safely pausing, rebuilding, deliberately restarting v4, and reloading the page. The unchanged launcher name is `start_autophysicist.bat`; v4 uses web 5174, backend 8788 and relay 9803. Port 5173 remains the separate v3 instance on this machine.

## Verification record

Final integrated verification passed. Focused tests use synthetic/injected sources and model responses, not paid API calls. The no-calculation full-chain fixture exercises twenty model responses through an authored Final Report with `publicationReady: false`; it is not a physics result.

The first integrated run had 2,687 server cases: 2,646 passed, 40 skipped and one test-watchdog failure. That twenty-call full-chain fixture reached Final Report with 19 calls and no workflow issues, but exceeded its 180-second test-only wall-clock limit under concurrent Windows I/O. Only this complete-chain test now allows 300 seconds; real provider timeouts, request/stage/task budgets and single-attempt recovery rules were not expanded. A complete rerun is required, rather than treating the earlier targeted successes as an integrated pass.

Completed results:

- `npm run verify` rerun: passed. Server suite: **2,687 cases, 2,647 passed, 40 skipped, zero failed** (253.7 seconds). The twenty-call runtime chain completed in 193.4 seconds. Skips concern absent historical fixtures or environment-dependent cases; they are not counted as passes.
- Dependency verification, six release-contract tests, lint, prompt/document freshness, frontend/backend TypeScript, twelve runtime-policy tests, production builds and built-release agreement passed. The Windows launcher wrapper passed its 36 offline scenarios.
- The initial browser QA incorrectly expected a Close dialog after the original inline model form. The QA script was corrected to inspect `.model-form` without submitting it; production App/server behavior was not changed to match that mistaken test. Subsequent checks/build/release validation and the corrected browser run passed.
- Edge headless at 1440 x 1000: v3 fixture, v4 fixture and live v4 all rendered. Eight main layout regions matched within one pixel on x/y/width. The live page showed 25 stages, eight completed stages, eight uploaded/evidence documents and Data-Need Check paused. The model form exposes no editable context/output capacities. Zero browser errors and **zero attempted browser writes** in the successful run.
- Both empty-state screenshots and the live screenshot were visually inspected. The original English layout was retained. Local receipt: `output/qa/v4-original-restoration-browser-rerun/acceptance-1788875882409.json`.
- Final release fingerprint: `cd03c9d8e75ec91644005f83332870b542651d1a489dd2e140f3fb5b08cddd76`. The final difference after the full server suite was the browser QA script; application/server runtime sources were unchanged. Matching frontend/backend snapshots were rebuilt and live-checked.
- The unchanged launcher successfully started v4 and its subsequent `-CheckOnly` reported all services/proxy ready. Its normal setup populated only the v4 `.venv` baseline (Python 3.14.5); this is launcher environment preparation, not approval or execution of a generated research program. No global Python or v3 environment was changed.
- The original v3 frontend/backend PIDs remained 15196/32284. Final v4 frontend/backend PIDs were 16872/40596; relay 43952. Process IDs are a historical observation, not future ownership authority.

The PDF skill required actual rendering and visual inspection. A safe synthetic two-page document was compiled with the installed TeX toolchain and both pages were inspected. Fractions, integrals and sums were legible; unsafe TeX was shown literally. This does not certify every equation in arbitrary future generated documents. JSON remains authoritative and PDF failure cannot spend a scientific correction allowance.

The preserved research task is `v4-a51860b3-94e6-4f16-943b-490799f6455d`, revision 45, paused at Data-Need Check, with no active attempt/command and seven reserved external responses. Its raw session snapshot before integration, after restart and after browser QA has the same SHA-256 `bd752abd703386feb67bbb10b85dd5f9cb4fc52123424d47ad48230dba8dd27b`. Engineering verification did not advance it.

## Remaining acceptance boundary

No live paid-provider full-flow run, new journal-level scientific judgment, GitHub upload or generated research-program execution is authorized by this engineering restoration. A subsequent explicitly started research run must test actual provider compatibility, retrieval quality, evidence sufficiency and scientific reproducibility. Software pass counts alone cannot establish those properties.

P2 performance follow-up: repeated binding/status reads hydrate the full scientific history and replay the transport journal; immutable transport appends also revalidate journal history. A read-only code audit found no repeated permission/model/author evidence publication or hidden API retry, but this cumulative I/O can grow superlinearly. Parallel Windows I/O is a plausible contributor to the full-chain test duration, not a measured diagnosis. Profile verified snapshot reuse before optimizing; do not bypass integrity checks or enlarge real call budgets as a performance workaround.
