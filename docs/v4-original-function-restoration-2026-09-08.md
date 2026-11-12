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

The browser and compiled backend carry separate baked release identities. Startup checks source/workflow/capacity agreement; stale browser mutations fail before reaching state-changing handlers. Read-only health checks remain available. An old owned service is preserved and reported, not silently replaced during a research call. Adopt a change by safely pausing, rebuilding, deliberately restarting v4, and reloading the page. The unchanged launcher name is `start_autophysicist.bat`; v4 uses web 5174, backend 8788 and relay 9803.

## Remaining acceptance boundary

No live paid-provider full-flow run, new journal-level scientific judgment, GitHub upload or generated research-program execution is authorized by this engineering restoration. A subsequent explicitly started research run must test actual provider compatibility, retrieval quality, evidence sufficiency and scientific reproducibility. Software pass counts alone cannot establish those properties.

Repeated history hydration and integrity checks can accumulate I/O. Profile snapshot reuse before optimizing, while preserving integrity checks and real call budgets.
