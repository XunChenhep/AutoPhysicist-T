# v4 release capability contract

This is an engineering release checklist, not a declaration that every original function, every provider or every scientific task is complete. `shared/release-capabilities.json` is the portable machine-readable map. `tools/check-release-capabilities.mjs` checks mapped files, route/UI anchors, actual named regression declarations, production-source inclusion, the fixed policy and all 25 official stage/artifact identities. A static check neither runs those regressions nor proves their sufficiency, launches a browser, calls a model or establishes scientific readiness.

The Source/Literature reader-report refinement is documented in
[the 4.2.20 readability record](v4-source-literature-readability-2026-09-21.md).
It preserves scientific originals and historical presentations, separates actual
reading from assessment, and keeps abstract mapping distinct from downstream
full-text comparison. Reader rendering and fresh-context author backtests are
separate acceptance evidence; neither establishes journal-level validity.

Recorded adverse native Data & Derivation outputs retain their nonpass status while
remaining primary readable/exportable artifacts. The exact original response,
directory, mapped content and downgrade binding are required; arbitrary failed
records are not eligible. New `data-reader-v2` presentations preserve historical
v1 files. See [the adverse derivation presentation record](v4-adverse-derivation-presentation-2026-09-23.md).

The original workspace control contract is documented in
[the UI restoration record](v4-original-ui-restoration-2026-09-08.md). Developer
handoff/transport APIs remain available but are not extra ordinary-page panels.
Visible Stop interrupts the current operation without terminalizing the project;
request timers and user time extensions retain their recorded identities and
fixed scientific budgets. The offline real-App timer/controls check is
`node tools/v4-request-controls-browser.mjs` after the production client build.

## Required operations and intentional differences

Each identifier below has exact source, route, UI and named test references in the JSON contract. “Required” means it must ship and be behaviorally verified for a release; it is not a recorded passing test result.

| Contract identifier | Release requirement or intentional boundary |
| --- | --- |
| `project_lifecycle` | New draft; title and revision-safe edits; activation retains the project identity; passive reads. |
| `upload_and_arxiv_source` | Exact user uploads or explicit bounded arXiv TeX/PDF acquisition; original bytes and failures retained. |
| `authors` | Save authors as persistent defaults for new projects; existing projects keep their own author snapshots. Admit metadata before future manuscript requests; no rewriting accepted science. |
| `recoverable_archive` | Archive/restore without data deletion; draft removal preserves previous source revisions. |
| `model_registry_fixed_policy` | Actual selected registry model, common fixed limits, no guessed model or capacity fallback. |
| `provider_raw_first` | Exact reservation claim, one dispatch, raw HTTP persistence before parsing and scientific acceptance. |
| `turn_auto_pause_resume` | One-step and bounded Auto, immediate Pause/Stop, explicit recovery without renewed budgets or automatic restart. |
| `bounded_literature_retrieval` | Exact metadata queries and a separate opted-in Data Acquisition capability for up to six contracted arXiv full texts; both share four durable retrieval operations, receipt barriers and explicit access limits. |
| `execution_configuration_approval` | Compatibility ID: existing interpreter/workspace configuration, task-intent execution without per-run approval, exact code/input binding, retained journal, 30-minute default and explicit user extensions. |
| `all_stage_artifacts_exports` | Accepted JSON for all official stages; explicit local text/TeX/PDF presentation and honest rendering failures. Manuscripts also provide optional author-written table/citation formatting, advisory delivery inspection and exact immutable source ZIP export without a new UI control or scientific pass. New 4.0.3 research sessions must persist an actual Final Report before closing, including clearly identified API-limited or local factual delivery when science cannot continue. |
| `browser_identity_source_closure` | Original English UI, portable isolated browser checks, matching frontend/backend/source identity and fail-closed stale writes. |
| `forward_only_difference` | Intentional: no upstream jumps or accepted-stage reruns; the display adapter never calls the old scientific engine. |
| `accepted_source_freeze_difference` | Intentional: accepted Source and artifacts stay immutable; draft deletion and recoverable archiving remain distinct. |

## Fixed contract, not provider capability

Every model uses 1,000,000 total context tokens, 384,000 maximum output tokens and 32,000 safety tokens: at most 584,000 input tokens. The independent response and HTTP JSON ceilings are 8 MiB and 64 MiB. These configured values do not prove provider support.

New manual research sessions bind the independent `providerInputAdmissionPolicy`. They send the complete selected input without equating UTF-8 bytes with tokens, and let the provider enforce its actual context limit. Historical sessions require explicit adoption at an idle operator-paused checkpoint, outside Program Execution; past requests retain their old admission rules. Adoption preserves every artifact, request counter and deadline. The serialized outgoing request has a separate 64 MiB transport ceiling, checked before a dispatch claim or network call. Only a recorded provider length rejection starts bounded complete-input recovery; output truncation remains failure. See [the policy and rerun record](v4-provider-input-admission-2026-09-21.md).

New complete research sessions pin `workflow-definition.json.forwardRuntimePolicy` version 4.0.3 and its hash at creation. They retain 8 requests per stage and 100 per task, with ordinary scientific repair 1 and exactly seven complex author stages allowed 2 instead of 1: Research Contract, Derivation Plan, Derivation Execution, Programming Plan, Program Data Preparation, Evidence Synthesis and Manuscript Draft. Format repair 1, transport retries 2, artifact-access calls 2 and continuation 1 share those stage/task caps. Non-Final stages may consume at most 99; one of the 100 is exclusively reserved for the first Final Report generation, charged even on failure or unknown outcome. Exhaustion routes forward without refunds and ultimately delivers a bounded API report or a local factual fallback, never request 101. Historical sessions without the new binding retain their original policy and records; the old uniform scientific-repair value is not the complete new-session contract.

The immutable manual-envelope validity/stage/task ceilings remain 24 hours, 48 hours and 14 days. New actual API operations and program runs default to 30 minutes under the shared operation policy, extended only by explicit user action within outer ceilings. Scientific programs share the effective engine deadline across child work; arbitrary global work-count stops such as 4,000,000 evaluations are prohibited, while scientific sampling/convergence and safety constraints remain. Neither recovery nor retrieval creates a new allowance. The separate simulation limits are not substituted for the manual limits. Dated readiness reports remain historical evidence, not automatically renewed acceptance.

The contract lists all 25 stages in official order and their exact core artifacts. The three non-identity aliases are `idea_generation` → `idea_board`, `idea_confirmation` → `idea_selection`, and `research_target_contract` → `research_contract_bundle`. The Source Digest and Source Formula Ledger retain their specialized presentation route; the same accepted-evidence rule applies to every stage.

## Open scientific and operational limits

| Contract identifier | Not established by a software release |
| --- | --- |
| `general_numerical_acquisition_limit` | General autonomous numerical-data acquisition. Literature metadata/abstract retrieval is not an arbitrary dataset, instrument or credential connector. |
| `journal_readiness_limit` | Novelty, journal suitability, correctness or reproducibility of an actual research result. `publicationReady` remains false by contract; an accepted Final Report is not publication approval. API-limited and local factual reports are separately identified with `scientificAcceptance: false`; mandatory delivery is not scientific success. |
| `provider_compatibility_and_host_safety_limit` | Every paid provider accepting the fixed limits, or arbitrary-code sandbox safety. Host execution uses intentional task Start/Continue and a suitable environment; no per-run approval or OS isolation is implied. |

Do not turn these rows into “completed” merely because the application has a similarly named stage, a synthetic chain passes, or a document renders. Actual scientific evidence, appropriate prior-work access, derivations/data, authorized execution when needed and substantive review remain separate obligations.

## Release acceptance sequence

1. Run `node tools/check-release-capabilities.mjs` (or the root package command that invokes it). It must report `static_contract_verified`, with `behavioralTestsRun: false`, `browserRun: false` and `scientificReadinessEstablished: false`.
2. Run the named regression suites from the JSON map and the complete project verification on the exact intended source snapshot. Preserve failures and skips as such; a test reference is not a test result.
3. Prepare and build matching release snapshots, then verify frontend/backend/source agreement. Mapped production files must appear in the actual exporter inventory, not a hand-maintained substitute. Publish both lockfiles and verification assets; omit credentials, app-data, research outputs and local environments.
4. Run `tools/release-browser-smoke.mjs` against an explicitly isolated build using its declared browser dependencies. Verify visible original controls, draft lifecycle, upload, title/authors, deletion/archive, settings and 25-stage navigation; generation, paid calls and external retrieval must remain blocked in this acceptance run. Its fixture is local to this project; no original v3 checkout or Codex installation is a dependency.
5. Record the commands, exact release identity, runtime/browser evidence and remaining limits. The checker intentionally stores no passing date, machine path, live task identity or success counter in this contract. Never mutate a paused research task just to verify a release.

The four checklist assets are `shared/release-capabilities.json`, `tools/check-release-capabilities.mjs`, `tools/tests/release-capabilities.test.mjs` and this document. The parent release inventory owns their shipping and hash inclusion. This contract does not alter `workflow-definition.json`, protocol versions or the hashes of previously reserved prompts.

Program reliability diagnostics and prospective author guidance are described in [the 4.2.18 repair record](v4-program-reliability-2026-09-21.md). Actual runtime storage limits and bounded non-atomic resource observations are distinct from model capacity and scientific validation; earlier receipts without observations remain historical records. This increment creates no new UI control, scientific stage, program-rewrite authority or publication verdict.

The separate [4.2.19 current-stage program amendment](v4-current-stage-program-amendment-2026-09-21.md) allows a newly bound task to append one complete program correction in Program Execution or Computation Review before a final downgrade. It preserves the original package and adverse evidence, requires actual execution within the original cumulative journal and fresh assessment, and selects an explicitly accepted version downstream. Only existing source-file contents may change; frozen scientific standards and preparation declarations remain fixed. The two entry stages share one task-wide amendment and use at most two scientific-repair calls within the existing stage/task caps and deadlines. Old sessions need explicit immutable policy adoption at an idle, operator-paused checkpoint before the first Programming Plan request; deploying new code alone grants no permission. No stage-navigation or UI control is added, and engineering tests do not establish scientific or publication readiness.
