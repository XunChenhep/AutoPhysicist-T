# AutoPhysicist v4 Architecture and Migration Boundary

Since 2026-09-24 the governing design is [the lightweight forward charter](autophysicist-design-charter.md), implemented as a separate engine path per the [implementation plan](v4-lightweight-implementation-plan.md). This overview describes the currently implemented v4 forward controller, which the [archived v4 construction charter](archive/autophysicist-design-charter-v4-forward-2026-09-23.md) explains. **Autonomous scientific runtime adoption: pending.** The isolated manual validation controller now uses the v4 forward machine definition; the inherited v3 research controller remains a separate migration reference, not the current manual validation entry.

## Current manual full-flow architecture

`manual-research-v1` connects all 25 stages through the existing isolated `/api/v4` controller and manual request/response transaction. `scientificSchemas.ts`, `scientificValidation.ts` and `scientificScope.ts` supply stage-specific structure, decisive evidence checks and append-only consequences; `manualResearchProtocol.ts` prepares exact declared context and exposes descriptive response schemas. It does not create scientific answers locally.

`sourcePackage.ts` preserves bounded original PDFs/TeX files and explicit extraction receipts. `CompactSessionStore` plus `V4BlobStore` store immutable payloads once and batch integrity-checked reads; historic revision chains remain verified. External documents/search responses are operator-supplied observations, not an assertion that the application executed retrieval. Required scientific reference closure is distinct from historical read/provenance lists, which do not silently reattach every old document.

`execution.ts`/`executionBridge.ts` require explicit code/input/scope approval and an absolute configured Python interpreter. They record actual output/log bytes, bounded attempt history and separate interruption/admission recovery. Ordinary continue/auto never runs generated code. This host runner is not a security sandbox; no autonomous untrusted-code readiness is claimed. The scientific Final Report and mechanical terminal report are separate read-only exports.

Fixed manual request/stage/task handoff deadlines (24h/48h/14d) come from `forwardWorkflow.manualValidationLimits`, alongside unchanged narrow-profile defaults. The runtime remains a validation mode, always `publicationReady: false`. See the [operator guide](v4-manual-research-stage-guide.md) and [current readiness checkpoint](v4-manual-fullflow-readiness-2026-09-08.md). The following older phase descriptions retain the scope of their historical profiles; they do not limit or certify the new full profile.

## v4 target architecture

The replacement keeps the existing source, evidence, rendering and safety components, but centralizes advancement in one forward-only controller. A stage can correct its own unaccepted output within budget, advance to an applicable later stage, pause for a real operator decision, or terminate. It cannot rewrite an accepted upstream authority. Later invalidity is recorded in an append-only claim/scope disposition; dependent claims stop, and only independently valid work continues.

Provider authors supply scientific artifacts and dispositions; local code supplies schemas, immutable identities, bounded attempt accounting, deterministic presentation and atomic state transitions. A failed scientific premise is not a networking error; malformed output is not a scientific negative result. All provider subcalls share stage/run caps. No fallback or restart renews them silently.

Three scientific outcomes are manuscript candidate, evidence-insufficient report and invalid-premise closure. Technical stops are separate. All end through a durable, readable final record without requiring a successful final API call. Candidate status is not journal acceptance or permission to submit.

Preparation isolates v4 ports, project paths and browser caches. Phase 2 adds an independently testable simulation kernel; adoption of the real scientific adapters, per-model capability budgets and full scientific result schemas remains pending. See the [test matrix](v4-preparation-and-acceptance.md), [phase 2 checkpoint](v4-phase2-controller-checkpoint-2026-09-08.md) and [execution plan](../V4_EXECUTION_PLAN.md).

### Phase 2 implementation boundary

- `workflow-definition.json.forwardWorkflow` owns the mock stage acceptance contracts, bounded budgets, terminal vocabulary and allowed forward skip. Its stage identities must match the existing navigator registry; synchronization generates the typed snapshot used by the new controller.
- `server/src/v4/controller.ts` is the sole simulation dispatcher. A command identity is bound to its action/model; a request reservation is committed before dispatch; raw responses are separately committed before validation and acceptance. Stage/task caps and fixed deadlines survive model changes, refreshes and recovery. An unconfirmed interrupted dispatch is not refunded.
- `server/src/v4/sessionStore.ts` publishes immutable, hash-chained revision snapshots through exclusive filesystem compare-and-publish. Corruption, unknown versions, gaps, symlinks and junctions fail closed. This intentionally favors a simple inspectable checkpoint over storage efficiency; incremental journal optimization requires separate recovery/integrity tests.
- `server/src/v4/routes.ts` exposes only `/api/v4` simulations and rejects real-mode input. `legacyBoundary.ts` and the old storage layer reject v4 identities. The `?v4ControlTest=1` page lazy-loads without importing the legacy App, only reads on refresh, and never automatically retries a POST.
- `mockProvider.ts` is deterministic synthetic test input, not a replacement scientific author. Every terminal has `simulation: true`, `publicationReady: false` and unknown real usage. No production credentials, retrieval, Python execution or PDF pipeline are reached.

Recovery distinguishes a saved raw response from an unknown dispatch. The former is locally validated and reused without another provider call; the latter pauses for an explicit user choice and keeps its consumed reservation. Shutdown disposal prevents new acceptance/dispatch work, but cannot revoke a filesystem publication already in progress. A persisted stop command is the durable stop boundary. None of these operations rewrites accepted upstream artifacts.

The stage envelope and five-idea/selection/contract identity fixtures are intentionally minimal. They do not validate real novelty, claim dependencies, execution permission, journal contribution or scientific sufficiency. Evidence-access and continuation budget categories are reserved in the contract, but real multi-call adapters are not yet connected. Phase 3/4 must instrument every outward call before those capabilities are enabled.

### Phase 3A implementation boundary

`forwardWorkflow.stageProtocols` registers the bounded offline four-stage profile and its stop-before-Idea boundary. A session pins its protocol ID and definition hash in addition to the workflow hash; unknown or changed protocol definitions fail closed. The generic 25-stage control mock remains a separate test path.

`stageProtocol.ts` supplies pure preparation/materialization/validation hooks. The controller validates the complete prepared prompt, hash, UTF-8 bytes, conservative token bound and declared capacity before reserving a provider call. The full prepared input is persisted with the attempt and reused for saved-response recovery; current templates cannot reinterpret an old raw response. Materialization may add exact source identities/template fields, but cannot overwrite authored values or change array lengths. Reference Intake alone permits the protocol's zero-call local mechanical registration.

`sourceLabFixture.ts`, `sourceLabProtocol.ts` and `sourceLabProvider.ts` are explicitly synthetic, not real scientific adapters. Source schemas and original-TeX fidelity checks are reused without the legacy PDF prerequisite, upstream rewrite or model-based rendering fallback. The profile accepts only the supplied fixture and records Literature as unqueried/limited evidence. Its capability numbers are offline test budgets, not measured model capacity. Advancing, pausing or recovering beyond its fourth accepted stage produces no extra receipt, revision or request; explicit stop remains available.

`presentation.ts` has a read-only scientific session port and a separate append-only presentation root (`app-data/v4/presentations`). It verifies accepted authority hashes, renders only through pure Source renderers, binds every delivered JSON/TeX/text/PDF/log byte sequence, and compiles through a fixed local XeLaTeX command with shell escape disabled. The attempt journal jointly protects request idempotency and the three-attempt authority limit; renderer upgrades do not renew it. Passive reads never compile; a failed or abandoned attempt requires explicit retry, and each attempt has a fixed 120-second deadline. Renderer failure cannot commit scientific state, refund science budgets or invoke an API. Files carry a simulation warning; compile success does not itself establish visual correctness.

This is offline Source short-chain adoption, not full phase 3 or formal research adoption. Live retrieval, arbitrary source intake, real model capability/usage, general scientific templates and the scientific Idea onward adapters remain unconnected. See the [phase 3A checkpoint](v4-phase3-source-checkpoint-2026-09-08.md).

### Phase 3B-1 implementation boundary

`providedSourceInput.ts` only decodes explicit, bounded UTF-8 text/TeX uploads, preserving raw base64 and exact decoded text in separate hash/byte fields. User-declared publication/version metadata is not fetched or verified. There is no server-path, archive, PDF or URL fallback. `providedSourceProtocol.ts` contains general structural instructions, not the synthetic lab's scientific answers. It reuses actual Source validators, complete source chunks and immutable upstream JSON; exact display fidelity is checked with the equations belonging to each chunk. Scientific unknowns have explicit authored diagnostic outcomes, not locally fabricated completeness.

The controller pins `manualProvider` and its hash independently of the scientific seed. Preparation uses exactly that declaration and persists the complete packet before entering `waiting_manual`. `totalRequests` in this mode counts reserved handoffs, not external HTTP dispatches. A manual answer must match attempt/fingerprint/prompt; raw response, payload identity and nullable operator usage publish in one transaction, followed by ordinary materialization/acceptance. Waiting refresh/recover is an exact no-op until the fixed deadline expires. Stopping or expiry prevents late first submissions. A timely saved raw answer can be finalized after restart without re-preparing or re-reserving. An identical answer under a fresh no-op key does not allocate another alias or receipt; only the first persisted submission key is reserved.

The `/source-validation/sessions`, `/sessions/:id/manual-request` and `/sessions/:id/manual-response` routes stay in the independent `/api/v4` namespace. GET only exports an already-persisted packet. The browser neither retries POSTs nor automatically sends the next request after a manual answer. Its API input/output DTOs do not pull server decoding or Node dependencies into the frontend.

`retrieval.ts` separates an exact disabled receipt from a bounded, explicitly offline transport/parser test port. No default network transport, official provider parser, durable retrieval budget or production query route is connected. Disabled receipts are source-SHA-bound; offline adapter receipts cannot be accepted as live Source evidence. Full response bodies remain inside timeout and byte limits in the injected tests. This is a foundation for 3B-2, not live-literature readiness.

The complete source seed is currently limited to 64 KiB and manual answers to 128 KiB; the default handoff deadline is five minutes. Increasing source scale requires separately verified blob storage, coverage, budget and recovery work. The presentation implementation remains the prior independent local renderer; this turn makes no new PDF visual-quality claim. See the [phase 3B-1 checkpoint](v4-phase3b-manual-source-checkpoint-2026-09-08.md).

## Inherited implementation reference — sections 1 onward

**Everything below describes the inherited v3-compatible engine, not compliance with the v4 target.** In particular the repair, receipt, retarget, exhausted-budget continuation and large-token policies are migration inputs, not exceptions to the new charter. Their detailed descriptions are retained so existing behavior tests remain meaningful until replacement. Generated stage blocks describe what the current machine registry actually contains.

## 1. Objective

AutoPhysicist is a local, API-driven research workflow that turns a source physics paper into an auditable journal-oriented research package. Completion is not the primary objective. The objective is a scientifically defensible result whose claims remain bounded by the evidence actually obtained.

## 2. Authority order

For the inherited implementation description below, this was the original authority order (its charter reference now means the archived v3 charter, not a claim of v4 compliance):

1. `archive/autophysicist-design-charter-v3-2.0.md`: inherited governing rules and boundaries.
2. This architecture overview: canonical system structure and execution strategy.
3. `README.md`: user-facing setup and workflow summary.
4. `autophysicist_workflow_prompts.txt`: generated audit of the active prompts.
5. Specialist operational notes such as `codex-live.md`.

Generated artifacts, old run notes, and compatibility code are not design authorities.

## 3. Generality boundary

The workflow engine is generic. Production prompts, schemas, local checks, routing, and fallback behavior may describe reusable scientific roles and mechanical contracts, but they may not encode one paper, one field, one named model, one observable, or an expected result. The API supplies domain-specific reasoning from the active source and evidence at run time. Paper-specific material is allowed only in isolated run artifacts and test fixtures.

## 4. System layers

### Web interface

Collects the initial source, model configuration, author metadata, and explicit operator decisions. It displays workflow state and saved artifacts but does not judge science.

### Workflow orchestrator

Maintains the stage state machine, constructs stage-scoped model requests, records repair counters, persists artifacts, and executes API-selected structured routes. It does not invent or repair scientific content.

### Model provider

Authors and judges the scientific work: ideas, claims, equations, data interpretation, derivations, program design, code, reviews, diagnoses, and repair routes.

All model-provider requests are text-only. Rendered computation figures and manuscript pages remain local, hash-addressed evidence for operator inspection. Review stages preserve an explicit visual-inspection limitation instead of inferring pixels from paths or extracted text.

### Artifact and evidence layer

Stores immutable scientific artifacts by path and SHA-256, assigns every saved output the non-destructive operational class `canonical`, `presentation`, or `history_debug`, exposes only canonical evidence through default Artifact Store reads, records call-input manifests, and carries API-authored Scientific State Packs between stages.

### Local execution layer

Compiles LaTeX, runs Python, captures complete logs, inventories outputs, resolves paths, and reports objective runtime facts. It cannot rewrite API-authored science or silently convert a failed scientific verdict into a pass.

## 5. Canonical workflow

The interface may show every stage individually, but the architecture has five compact phases.

<!-- AUTOPHYSICIST_WORKFLOW_PHASES_START -->
### Source

Reference Intake -> Source Resolution / Source Digest -> Source Formula Ledger -> Literature Survey

### Idea

Idea Generation -> Novelty Context Check -> Idea Selection -> Research Contract

### Data & Derivation

Data-Need Check -> Data Contract -> Data Auto Acquisition -> Data Intake Validation -> Derivation Plan -> Derivation Execution -> Derivation Review -> Calculation-Need Check

### Program & Evidence

Programming Plan -> Program Data Preparation -> Program Execution -> Computation Review -> Evidence Synthesis

### Manuscript

Manuscript Draft -> Manuscript Review -> Journal-Fit Review -> Final Report

<!-- AUTOPHYSICIST_WORKFLOW_PHASES_END -->

If the API-authored Calculation-Need Check returns `no_calculation_required`, the program branch is explicitly skipped and the workflow proceeds directly to Evidence Synthesis. Evidence Synthesis then assesses the source, data, derivation, and review evidence without treating the intentionally absent program or Computation Review artifacts as a gap.

Research Contract is one user-visible scientific stage backed by one versioned authority bundle: a signature-bound Target Definition, compatible Target Novelty Authority, and a precommitted Claim-Evidence Contract. The three components remain separately immutable and addressable for audit and migration, but they are not separate navigator stages. The stage is incomplete and unavailable downstream until the bundle is `active`, every signature agrees, exact-target novelty recommends `advance`, and the Claim-Evidence Contract is complete before result-bearing execution begins.

Figure PDFs are outputs of Program Execution, not a separate scientific stage. Program Execution remains incomplete when figures required by the API-authored program contract have not been produced.

Evidence Synthesis is one user-visible scientific stage. Its internal evidence-inventory and claim-decision records are two subtasks of the same synthesis, not two independent stages.

Theory Derivation Addendum is a manuscript-facing output generated only after Derivation Review passes. It is not a review, router, or independent decision stage.

Derivation Execution is one scientific stage. Equation/convention locking, algebra construction, algebra self-audit, and manuscript-ready derivation are internal responsibilities of that stage rather than separate navigator stages.

Program Execution is one scientific stage. Complete Python authoring, internal numerical validation, any necessary scientific expansion, local execution, and figure/output collection are internal responsibilities rather than separate navigator stages.

## 6. Direct-first model-call strategy

AutoPhysicist uses the simplest complete call that can carry the stage safely.

1. Resolve the current authoritative artifacts for the stage.
2. Deduplicate exact content by hash and omit `presentation` and `history_debug` bodies from default scientific handoffs. Those files remain cataloged and openable but are not API context.
3. Build one stage-scoped request with the complete required evidence.
4. If the request and requested response fit the project-wide workflow budget, make one complete API call.
5. Do not split merely because the output has several sections, equations, files, figures, or code modules.

Derivation Execution follows the same rule: request one complete derivation artifact containing its internal equation lock and algebra audit. Program Execution requests one complete runnable Python package and its execution contract whenever they fit.

Program Data Preparation binds one complete Program Execution package by default. Complete-module generation and semantic chunks are capacity fallbacks inside the same stage, not separate scientific or navigator stages.

`shared/model-capacity.mjs` is the single fixed capacity policy for model-registry projections/saves, inherited provider request arithmetic, and new manual validation entry points: 1,000,000 total context tokens, 384,000 maximum output tokens and 32,000 safety tokens. `server/src/services/modelTokenBudget.ts` consumes that policy; per-model registry values no longer override it. The complete-output input allowance is 584,000 tokens, not 1M input plus 384K output. This is an application configuration, not measured provider capability. Passive reads do not rewrite stored credentials or historical tasks. A paused legacy manual session can explicitly adopt the fixed policy through an append-only audited receipt; old attempts retain their exact capacity, prompt and fingerprint. Provider rejection remains a real failure and never authorizes truncation, hidden retry or automatic capacity expansion. Model image input remains disabled at the provider boundary; figures remain local evidence referenced through text and provenance paths.

## 7. Token-limit fallback

Fragmentation is allowed only when the measured complete input exceeds the project-wide computed input budget, or when the provider returns a genuine output-length limit at the 384,000-token maximum output. A retry may reuse that maximum but cannot expand past it.

The fallback must:

- preserve every byte of authoritative text in immutable chunks;
- record artifact hashes, chunk ranges, and coverage;
- let the API author rolling checkpoints and the final Scientific State Pack;
- resume without repeating completed chunks;
- reassemble a complete API-authored stage result;
- never let local code summarize, select, rank, or synthesize the missing science.

A token or transport retry is still the same scientific attempt and does not consume a scientific repair opportunity.

Derivation Execution and Program Execution may each use at most one conditional internal continuation when the provider reports a genuine output-length limit or the returned transport is structurally incomplete. The continuation returns a complete replacement artifact or completes a hash-tracked package assembly; it is not a review, a repair route, or a new workflow stage.

## 8. Context and handoff

Each call receives only the current stage's canonical authoritative state, not a recursive copy of the entire workflow history. Presentation renderings and history/debug files remain preserved in the session inventory. Exact older scientific evidence can be promoted only by an explicit stage contract; it is not exposed by default list, search, or read operations.

Stage inputs use three explicit tiers: authoritative current state, compact provenance identity, and exact on-demand evidence. Broad background artifacts that have already been distilled into a stage-specific authority remain registered in full but are not recursively embedded. When a stage requires API-selected evidence access, the API must inspect or explicitly defer every current-call artifact; local code only executes the requested exact reads.

Catalog discoverability is not a coverage obligation. The API can list, search, and read the complete immutable history when a named question requires it, while the planner and structural coverage checks classify only the current call's registered authority set. A late-stage review must not replay or classify the entire historical catalog merely because those artifacts remain available.

Source authority carries a structured calibration-and-inference provenance audit. Source Digest records whether fitting, calibration, optimization, estimation, inference, or a dependent reported result appears in the reviewed material. Source Formula Ledger then links each calibrated or inferred parameter and every dependent quantity or statement to all applicable provenance groups. Each group records source presence, partial presence, or absence for the objective function, data selection and range, weighting/error model, optimizer/hyperparameters, initialization/bounds/convergence, and parameter uncertainty/covariance. Missing dimensions remain tagged unresolved material while source review can still be complete. Printed fitted values authorize only source-baseline reproduction in the reported calibration scope; any extrapolation remains conditional until separately accepted method/data authority, uncertainty propagation, and validation close the relevant claim route. The same rule is injected into Idea Generation, Research Contract, data, derivation, manuscript, and journal-fit prompts so a later stage cannot silently upgrade source-reported precision.

Literature Survey keeps two bound views of one API-authored assessment. The machine-readable screening audit accounts for every candidate and the mechanically saved candidate files retain lossless bibliographic metadata. The complete de-duplicated provider candidate pool reaches the API before any downstream bibliography ceiling is applied: local code must not keep the first \(N\) search records or otherwise choose scientific relevance. The API may carry forward at most 100 newly searched or user-supplied references, with fewer preferred whenever warranted; source-context references are preserved separately. If API triage fails, unreviewed search candidates are not promoted locally. The human-readable survey presents the preserved source context and references selected for downstream use, while summarizing marginal and excluded records by count and rationale. Search-query generation receives the Source Digest, compact source identity, and recovered source citation keys rather than a recursive source-package manifest; unusually long author lists remain in the bibliographic artifact instead of being duplicated in model prompts or chat.

Novelty Context Check receives the complete current idea records, the authoritative Source Digest and Formula Ledger, the complete Literature Survey, the source bibliography, the API-authored idea-specific search plan, the cross-idea unique canonical record table (`novelty-unique-records.json`, one group per alias-united canonical identifier with every retained provider record kept verbatim), and one per-idea hit list naming the identifiers each dedicated search returned; legacy runs whose candidate files predate that table, or whose written table does not carry exactly `metadataCandidateCount` groups, fall back to the complete per-idea metadata result files. The standalone candidate-reference pool is not repeated because the Literature Survey already accounts for it; exact candidate records remain available through the Artifact Store. Portable multi-term queries are adapted to each provider without scientific rewriting; the arXiv adapter preserves every API-authored lexical unit and joins the units explicitly with `AND` so a precise query cannot silently become an implicit-OR result flood. Because this makes whitespace-separated terms conjunctive, the API search planner uses the smallest scientifically discriminative terms for one overlap dimension per query and splits orthogonal concepts into complementary queries. An over-conjunctive sparse result is recorded as a search-coverage limitation, not interpreted as evidence that no prior art exists. A Research Contract requires an omitted-tail requery only when one `unresolvedNoveltyObligations` entry assigned to Novelty Context Check explicitly combines that recovery action with its omitted, retention-cap, or truncated-record scope; unrelated words elsewhere in the JSON are never combined into a synthetic obligation. When that requirement exists, each current API-authored idea plan declares its intent with the structured `omittedRecordRequery` boolean; rationale prose is not the current transport authority. A missing field in an older stored plan retains a narrow legacy-text fallback, while an explicit structured `false` is authoritative. The marker records plan intent and execution eligibility only: it never claims that old tail identities were recovered or that coverage became exhaustive. Fresh arXiv and INSPIRE retrieval is a deliberately bounded, non-exhaustive title-and-abstract metadata screen: the API authors at most six queries per idea, and the orchestrator retains at most 40 de-duplicated provider-ranked records per idea. Provider terminal state applies only to that bounded request and never establishes corpus-wide coverage. The arXiv official-search fallback preserves the exact query, the same declared bounds, stable identities, polite cadence, and an explicit fallback marker. Every provider execution records page coverage, available/result counts, termination reason, fallback use, and success, zero-result, HTTP/network/parse failure, disabled, or incomplete status. Cap-limited sampling, sparse results, provider failure, timeout, and unavailable abstracts remain explicit partial-coverage risks rather than evidence of absence.

After metadata retrieval, the final Novelty Context Check uses stable bibliographic identity, title, abstract, provider coverage, and retrieval diagnostics only. This is a deliberate bounded-work principle: completeness means complete handling of the declared title-and-abstract evidence set, not consuming an unbounded external corpus. The orchestrator does not select, download, extract, or send candidate paper bodies for Idea-stage novelty screening. The API identifies structured closest-literature risks, explains overlap and difference only to the level justified by the abstracts, preserves unavailable-abstract and provider-coverage limitations, and classifies carried novelty obligations as current-target or archival-only. Local validation checks only identity, enumeration, metadata traceability, coverage acknowledgement, recommendation/route consistency, obligation disposition, and required transport fields before giving the API one structural repair opportunity. Bibliographic transport fields may receive mechanical encoding normalization, but scientific text and judgments are never rewritten locally.

The novelty report records every strong close-work warning with a stable identifier, its abstract-level risk rationale, safe provisional wording, and a later human full-text-verification action. Those warnings are visible limitations but do not, by themselves, produce `needs_human_review`, a blocking repair route, or a refusal to advance to Idea Selection. Full-text verification can be required later for a submission-level novelty claim or through a separately contracted theory/equation evidence path; it is not part of the automated Idea novelty pass.

Research Contract preserves that distinction explicitly. It carries the bounded abstract-screening conclusion, close-work risk warnings, prohibited overclaims, and later human-verification route without manufacturing a current blocking obligation. Abstract screening never authorizes exhaustive, first-use, or first-in-field language and must never be relabeled as `full_text_verified`.

The handoff target is minimum but complete: every load-bearing fact, equation, claim, constraint, unresolved issue, evidence identity, and repair obligation required by the receiving stage appears exactly once. Stale, superseded, presentation-only, and byte-identical duplicate bodies are not inlined, but remain exactly addressable. Reducing prompt redundancy must never remove potentially relevant science, and preserving complete evidence must never require recursively copying the entire history.

Idea Generation and Research Contract apply this rule prospectively as well as retrospectively. Idea Generation produces exactly five scientifically distinct, structurally complete candidates; every candidate exposes the full load-bearing dependency set, authority/evidence route, failure consequence, feasibility verdict, fallback, retarget trigger, and canonical scientific-target identity signature. A board with fewer or more than five valid candidates is an explicit incomplete-generation outcome, not an invitation to add superficial variants or advance silently. Novelty Context binds the exact board and records two independent dispositions for each candidate: standalone recommendation and synthesis eligibility.

Idea Selection jointly reads the five candidate records and their bounded Novelty Context assessments. It produces one finalized research target by either retaining one standalone-advancing candidate or synthesizing the smallest sufficient set of two or three synthesis-eligible candidates. A valid synthesis records the normalized constituent set, each constituent's indispensable complementary contribution, one unified physical question and central deliverable, the integration mechanism, and a counterfactual explanation of why every smaller set falls below the intended publication bar. The three-constituent ceiling is mechanical; scientific sufficiency and coherence remain API-authored. Parallel mini-projects, thematic bundles, and score aggregation alone are invalid combinations. At most one non-load-bearing candidate-derived companion section is allowed, and it must pass a removal test proving that target identity, central claims, critical path, and publication class are unchanged. If no allowed set meets the publication bar, the API emits the explicit no-selection state `recommendationStatus=not_selected`, `journalLevelPotential=regenerate_required`, and `selectionMode=none` with zero constituents. Continuing from that checkpoint generates a new board of exactly five candidates rather than rescoring or rechecking the rejected board.

Selection carries every constituent's standalone and synthesis dispositions, closest-work warning, coverage limitation, safe wording, human-verification recommendation, and unresolved obligation without averaging them into one optimistic score, and adds explicit integration-level risks. Every constituent must be `constituent_eligible`; a candidate may be standalone-insufficient yet still contribute an indispensable, evidence-bounded element. Every multi-idea synthesis is marked for one consolidated-target pass through the same bounded title-and-abstract Novelty Context Check after Research Contract has formalized the target definition. A materially revised single target receives the same exact-signature check; only a truly signature-equivalent single may use a hash-bound reuse receipt. The target definition may be authored first, but the Claim-Evidence Contract and all later stages remain unavailable until that recheck passes. The active Research Contract Bundle then turns the finalized target into a machine-readable dependency graph and freezes claim/evidence, decision, held-out, leakage, uncertainty, stop, and retarget rules before result-bearing execution. The Claim-Evidence Contract binds every Target `evidenceDependencies` entry explicitly marked `supporting` through one exact `sourceDependencyId` and preserves its supporting role; local validation checks only this ID/role continuity, while the API remains responsible for the dependency's scientific meaning and sufficiency.

For ordinary dual-output stages, the machine artifact is accepted before API-authored LaTeX serialization. Local code checks only required fields and exact current-call coverage; one incomplete response is returned to the API for a complete scientific repair. Source Digest and Source Formula Ledger are the explicit source-authority exception: each uses one JSON-only scientific call, and deterministic local code renders the accepted JSON as a TeX/PDF report without another model call. For resolved TeX, the Ledger response contains scientific annotations keyed to engine display and inline-math templates; local code joins the exact source bytes and derives conservative execution/provenance projections before validation. The same current contract applies to the manual/API injection channel, which needs only the two complete scientific JSON objects; caller-supplied Source LaTeX is not an acceptance dependency. Every primary or bounded JSON-contract-retry call writes a provider-pending receipt before transport, persists response bytes/hash before parsing, and then finalizes the same receipt. Its retry count remains separate from scientific validation-gate repair budgets, without implying that every rejected contract field was merely JSON syntax. Every local Source view is hash-bound to its canonical JSON, renderer, exact PDF input route, and Digest input fingerprint. Resolved TeX parts and non-TeX source-text parts receive separate mechanical chunk identities before exact-display validation, while all chunks still travel in the same complete API request. Presentation TeX is removed from a call only when a registered sibling JSON authority exists; a sole TeX scientific input is retained. If the complete inline Source evidence exceeds the model's declared context budget, the call fails closed before semantic compaction; a chunk summary is never accepted as journal-grade Source authority.

Program Data Preparation additionally receives a lossless mechanical index of every Programming Plan field, step input, output, acceptance check, constraint, publication requirement, blocker, and repair route. The API must classify each item exactly once and bind it to the Code Generation handoff or explicitly defer/block it. File reads and future generated dependencies are separate structures, so a not-yet-created validation package cannot be presented as an existing immutable input.

Program Planning and Program Data Preparation receive an explicit data-authority envelope instead of a locally named "current data state." The envelope preserves the selected upstream workflow data artifact without scientific rewriting, labels it as a provenance baseline, and records exact pointers to later API-authored contracts, validation, derivation, review, calculation, handoff, and plan authorities. Local code may exclude earlier workflow-operation paths from automatic prepared-input registration, but it must keep those paths in the exact baseline for provenance. The receiving API compares the baseline with the exact later authorities, records every material conflict and disposition, and routes unresolved conflicts upstream. Local code never resolves those conflicts or promotes the baseline to current scientific truth.

Programming Plan input obligations and immutable file references are mechanically distinct. A prose requirement remains in the lossless plan-coverage index; only an exact catalog artifact ID or concrete file path is resolved as a readable artifact. An unresolved explicit reference produces a missing-artifact marker, while an unmatched prose label never creates a false missing-file blocker.

Once the Research Contract Bundle is active, originating ideas are carried only by stable identity, signature, constituent contribution, and exact novelty obligations. Earlier summaries and proposed scopes are provenance, not downstream authority. Data and later stages follow the active Target Definition, Target Novelty Authority, Claim-Evidence Contract, and stage-specific exact evidence. Bundle components remain separately addressable machine artifacts for exact provenance, versioning, and backward-compatible migration.

The Scientific State Pack is API-authored navigation and coverage state. It identifies the active target, claims, equations, data assets, constraints, unresolved issues, exact required reads, and deferred records. It never replaces exact evidence.

Every model call records a `call-input-manifest.json` containing the budget, included artifact identities, hashes, reads, chunks, and missing required inputs.

## 9. Workflow definition and session evolution

`workflow-definition.json` is the machine-readable source of truth for Stage Navigator labels and order, Research Workflow milestones, durable server stage ordering, and generated workflow sections in README and this overview. Run `npm run sync:workflow-docs` after changing it; `npm run check:workflow-docs` detects drift.

Every persisted research session carries an explicit schema version. Legacy unversioned sessions migrate forward through named, monotonic migrations and are normalized without resetting scientific repair counters or rewriting API artifacts. The storage layer writes migrated state atomically. An unknown newer schema fails closed and leaves the stored record uninterpreted rather than guessing compatibility.

## 10. Artifact contract

- Machine-readable scientific state: API-authored JSON.
- Human-readable scientific artifact: normally API-authored LaTeX/TeX compiled locally to PDF; Source Digest and Source Formula Ledger are deterministic local views of their accepted JSON, with Formula Ledger math previews restricted to exact engine-validated source TeX that passes a closed renderer whitelist.
- Executable research code: Python.
- Manuscript-facing figures: PDF under `figures/`.
- Runtime evidence: complete stdout, stderr, exit status, file inventory, path, size, and SHA-256.

Canonical PDFs use candidate-first promotion: compile and validate a pending file, then atomically or reversibly replace the accepted path. A failed rerun leaves the prior accepted PDF intact. Final Report JSON, TeX, and PDF are promoted as one reversible terminal bundle. Call manifests record image hashes and metadata but never duplicate Base64 image bodies into textual audit logs.

Stages needing independently authored JSON and LaTeX use two bound calls: JSON first, then a LaTeX rendering of that accepted state. Source Digest and Source Formula Ledger instead use one JSON-only call apiece and a deterministic local presentation, because exact source transport and machine authority must not be re-serialized by a second weak-model call. The model annotates engine template identities; local materialization restores exact display/inline source fields, derives reverse provenance links and effective executability, and keeps table cells nested under stable row identities. Exact-template rows are then checked field by field. The dedicated Source compiler consumes the saved canonical TeX bytes directly, and presentation binding records validate the current JSON/TeX/PDF bytes before a Digest checkpoint is reused. Local rendering may improve presentation mechanics but cannot alter scientific meaning.

Each local Python execution is assembled in an immutable run-specific workspace. The orchestrator stages only the current accepted API code package, the exact Program Data Preparation control artifacts, SHA-256-verified required inputs, and API-declared selector views. Historical code, whole upstream stage directories, and undeclared files are not runtime inputs. A capacity-driven package continuation may use additional assembly checkpoints, but the accepted package is executed as one Program Execution artifact. After API review accepts a run, selected outputs are promoted explicitly to the canonical `program/` directory while the immutable run evidence remains in place.

The model-visible workspace for a new session is separate from the repository and private application data. File tools enforce lexical and canonical real-path boundaries, reject credential-like paths and link escapes, and keep unsandboxed terminal execution disabled by default. Auto Research stops before any local Python syntax or execution process. The orchestrator persists an awaiting-approval request containing the selected program ID and the exact SHA-256 of every executed Python path and byte. A workflow continuation may create a user receipt only for that already displayed pair; the manual endpoint must explicitly echo the same pair. Receipts survive restarts, are auditable, and cease to authorize execution as soon as the package changes. Session reads are passive, while Auto Research recovery uses a distinct resume command.

## 11. Data boundary

Data handling is contract-driven. The API identifies required quantities, provenance, units, normalization, and validation conditions. Auto Research defaults to Off so each completed stage can be inspected. External Data Acquisition defaults to On but is user-switchable. The source article is the seed and documentary authority for material reused from it, not the boundary of the new scientific project. Verified public literature may provide theory authority in either mode. When acquisition is On, reproducible public numerical data may become load-bearing only after autonomous acquisition and Data Intake Validation; when Off, external numerical datasets remain non-load-bearing.

Data-Need Check receives the unified Research Contract, a mechanical Source Manifest projection retaining every file's path, byte length and SHA-256, and the complete Source Formula Ledger. When the contract contains literature evidence or active novelty obligations, the current Novelty Context Check is added as the freshest authority for provider coverage, the bounded abstract-screening conclusion, close-work risk warnings, and follow-up disposition. This screening may constrain novelty wording but cannot establish full-text readiness for a separately contracted literature-evidence D-ID; historical risk text remains provenance and does not become a current data blocker by itself. Data-Need Check classifies every evidence ID into available evidence, a pre-existing or API-materializable input, or downstream-generated evidence obligations. Derivations, computed quantities, generated figures, and review verdicts belong to later stages and are never presented to Data Auto Acquisition as missing data. Supporting or optional external comparisons may be deferred without blocking the central target. Once the contract and exact source authorities exist, the Source Digest is not repeated in this handoff.

Data Contract receives the complete Data-Need Check, stage-specific mechanical projections of the unified Research Contract, the Source Manifest, and the Source Formula Ledger. When literature freshness matters it also receives a projection of the current Novelty Context Check, so a nonblocking close-work warning cannot silently turn into automated full-text acquisition. The projections retain the complete current scope, claim/evidence map, stop conditions, and repair routes needed by this stage; full originals remain immutable in Artifact Store for API-selected reads. Data Contract preserves each current D-ID exactly once with its purpose, claim/evidence mappings, role, input kind, provenance class, and status. It also carries every upstream expected-field and source-candidate entry verbatim into the corresponding contract arrays, preserves the extraction route and missing-input action exactly, and retains the upstream validation check as an explicit contract check; additive contract refinements are allowed, but omission or rewriting is a mechanical continuity failure. Every requirement has an `authorityDependencies` array. It is empty by default; when an independently acquired authority must be translated into source-model variables, the API adds the sole structured dependency `{artifactKind: "source_formula_ledger", use: "source_variable_mapping"}`. Local routing never derives that dependency from prose. Downstream-generated evidence IDs remain a separate unchanged set. If the active research itself needs literature or theory authority beyond abstract screening, the Research Contract and Data-Need Check must create a separate explicit D-ID; its acquisition requires stable scholarly identity, full-text access, and exact locators. Public numerical data require a reproducible payload route and data conventions. CSV is used only when the API has already authored a materialized simple numeric table; unresolved acquisitions, literature, formulas, and future outputs stay in JSON/LaTeX.

External Data Acquisition grants permission rather than forcing a search. Data Auto Acquisition is entered only when the API-authored Data-Need Check marks an item `candidate_needs_extraction`, or marks it `requires_api_acquisition` while the current mode permits acquisition or the item is public scholarly authority. A Data Contract cannot use `ready_for_intake` to override that predicate, and runtime routing rechecks it before honoring a direct-intake declaration. Available and deferred items proceed directly to Data Intake Validation, and the same decision function drives Auto Research, manual continuation, and Stage Navigator.

Data Auto Acquisition receives a compact acquisition handoff, the authoritative Data Contract, the complete Source Manifest, and the Source Formula Ledger. The handoff carries every current D-ID exactly once, only its linked claim and evidence obligations, the active target identity, and any exact contracted novelty queries. It does not recursively repeat the Source Digest or full upstream contracts. Retrieval branches by `inputKind`: numerical needs search for reproducible payloads and conventions, scholarly needs search for stable literature or theory authorities and exact locators, and source-material needs use the registered source package before external retrieval. Search metadata and excerpts are discovery aids rather than accepted evidence. The API must select an exact downloadable locator explicitly; only `selected_for_download` records are fetched. The orchestrator stores the raw file, checksum, and a mechanically extracted non-authoritative text representation when possible. Scientific acceptance, identity checks, and allowed downstream use remain API decisions in Data Intake Validation.

Data Intake Validation receives stage-specific mechanical projections of the current scope and claim contracts, the authoritative Data Contract, a compact Data-Need D-ID continuity projection, and the actual serialized payloads deduplicated by resolved path. Source-bound D-IDs retain the prior behavior: both Source Manifest and Source Formula Ledger are supplied. An external D-ID carrying the structured `source_formula_ledger/source_variable_mapping` dependency receives the Formula Ledger for that mapping boundary without incorrectly treating the external payload as part of the source package or injecting Source Manifest. No source authority is inferred from prose. It receives the current Novelty Context verdict with its title-and-abstract metadata provenance and risk warnings, but no closest-work paper bodies exist in that Idea-stage package. When a separate contracted literature-evidence D-ID requires full text, the data/evidence acquisition path supplies its own exact locator/checksum-bound payload for validation. The stage produces one structured validation record per D-ID and decides whether the active declared scope and all load-bearing inputs are ready. Supporting or optional gaps stay explicit without automatically turning the project into a diagnostic note.

Public downloads use at most three attempts inside one five-minute deadline shared by redirects, body reads, and waits. Only 429, 5xx, network/body-read failures, and timeouts are retried, with bounded `Retry-After` handling or deterministic 1s/2s fallback delays; deterministic client errors stop immediately. The raw-data manifest records the transport attempts and terminal outcome so later validation can distinguish an unavailable source from a transient provider failure.

Program stages may consume only accepted prepared data and their binding/provenance manifests. Missing evidence remains explicit and triggers an API decision to repair, revise claims, revise the Research Contract, or return to Idea Generation. It is never silently fabricated or delegated to the operator after the initial source submission.

Switching the acquisition mode after Idea Generation invalidates the policy-sensitive idea board and downstream artifacts while preserving source and literature artifacts. The regenerated project then uses the same contract, provenance, checksum, normalization, and API-validation boundary.

Data-Need Check also receives a bibliographic identity projection of the accepted Literature Survey's complete `referenceInventory`. It retains original candidate numbers, row positions, supplied identifiers and explicit versions, with the original path, byte size and SHA-256. It does not re-index current session references, select scientific inputs, repeat abstracts or historical novelty judgments, or imply that a paper body or numeric payload has been acquired. Missing or ambiguous identity remains explicit rather than being guessed from another list.

Data-Need continuation uses one shared route selector for manual control, Auto Research and presentation. A nonempty input inventory must keep the Data Contract handoff even when its inputs are available; recommending Derivation Plan for that inventory is a mechanical inconsistency. The independently registered `data_need_check` gate has one automatic upstream repair round, configured in `workflow-definition.json`, for an explicit API recommendation to Research Contract or Idea Generation. It uses the canonical repair packet, accepted material revision, bound receipt and originating-gate recheck lifecycle; transport retries do not spend the scientific round. Its own Target or Idea repair cannot reset that counter, and returning through the current Target, Novelty and Claim-Evidence authorities must precede the Data-Need recheck. After exhaustion, manual `continue` carries unresolved findings and the complete input inventory forward to Data Contract without changing the API verdict, while `rerun` explicitly authorizes an extra repair without replenishing the automatic allowance. Auto Research takes the same caveated forward path. A normal recommendation to Data Contract, including `blocked_needs_api_acquisition`, does not spend the upstream repair round. This is a minimal registry integration for Data-Need, not a claim that all charter governance migrations are implemented.

## 12. Validation and repair

Each scientific validation gate owns one independent, monotonic automatic upstream repair per active Research Contract Bundle. The API authors the verdict, exact diagnosis, and structured route; the orchestrator records and executes it. The Gate Registry assigns one closed class enum and owns each gate's unlock, exhausted behavior, and missing-route policy.

Calculation-Need Check also owns an independent `1/1` budget. A `blocked_return_to_derivation` verdict stays at its checkpoint until the shared repair protocol executes the selected Derivation Plan or Data Intake Validation route. An accepted revision and receipt spend the attempt, not the failed check or route dispatch. After exhaustion, `continue` closes the blocked branch with an internal Final Report; `rerun` requests another explicit repair without resetting the counter. This is distinct from the valid `no_calculation_required` route into Evidence Synthesis. Old manuscript or Journal-Fit artifacts cannot upgrade a currently blocked calculation branch.

A route to an already exhausted, caveated-forward review without changed upstream evidence is a refused no-op, not a spent repair. Auto Research pauses for an executable API-authored route. Dispatching a source-gate recheck does not close its packet: a running or failed recheck retains its packet, receipt, and new decision. Caveated continuation archives that routing transaction as `superseded`, not scientifically `closed`, and never charges an interrupted repair; its unresolved findings remain in downstream caveats.

Transport retries are separate from scientific repairs. One OpenAI-compatible provider completion shares a single extra HTTP request across transient-error retry and provider-role compatibility; permanent client or authentication errors do not repeat the same request. Three consecutive failed automation passes at one stage pause Auto Research with the checkpoint intact. Explicit operator resume can try again after the endpoint or model is corrected; an outage never spends scientific return budget.

After that one repair is exhausted, a `review_verdict` gate may expose caveated forward progress only into work that does not use the failed load-bearing authority as support. An `authority_producing` gate needs a model-authored degraded or blocked artifact; a `non_substitutable_authority` holds, repairs, retargets, or closes scientifically; a `hard_scientific_fork` follows its recorded terminal; and `operational_safety` holds without spending scientific budget. An explicit operator may request diagnostic-only traversal after exhaustion, including from a non-substitutable gate, so the remaining implementation paths can be tested and an internal Final Report can be assembled. That control writes a target- and verdict-bound receipt, preserves every unresolved finding, marks all dependent artifacts `diagnostic_only`, never activates the Research Contract Bundle, and cannot end in `submission_candidate_closure` or `submission_ready`; a target-novelty failure can yield only a diagnostic Claim-Evidence draft until the same signature receives a genuine API-authored pass. Auto Research never selects this operator-only control and never opens a second automatic loop. A missing or unrecognized route receives one bounded route-completion request and then pauses because local code cannot choose a scientific owner.

Manuscript Review performs both the journal-readiness audit and root-cause routing. A non-ready verdict must contain exactly one primary repair route to a current canonical stage; there is no separate Repair Router stage or Router artifact in a new run. Journal-Fit Review receives a compact current-authority handoff: the complete manuscript, its compile/render and citation audit, the unified Research Contract, Evidence Synthesis, Manuscript Review, and the final derivation/computation reviews. Older source, derivation, program, and execution artifacts remain available through the immutable Artifact Store and are read only when a named venue-fit question requires them. Journal-Fit Review may classify the accepted manuscript more conservatively, but it cannot silently exceed the readiness accepted by Manuscript Review. It carries unresolved blockers into Final Report and does not initiate another repair loop.

After an eligible `review_verdict` gate's automatic `1/1` opportunity is exhausted:

- `1` or `continue` advances with the unresolved caveat preserved everywhere downstream;
- `2` or `rerun` executes the same API-recommended route manually without resetting the budget.

Those UI aliases are absent where the Gate Registry prohibits continuation. No restart, model switch, polling path, or legacy flag may reset or bypass a gate. Only an API-authored materially revised target with a new signature, compatible novelty authority, and new active Research Contract Bundle starts new downstream budgets.

For an exhausted gate that exposes the explicit operator diagnostic control, the UI and API must state before dispatch that `continue` means internal diagnostic traversal, not acceptance. The persisted `operator_forced_diagnostic_continuation` receipt is the authority for that interpretation. Its caveat is permanent across every downstream handoff and terminal record unless a later API-authored pass closes the same signature-bound gate.

All returns share one persisted repair transaction:

1. The originating API review writes its exact verdict and structured route.
2. The orchestrator creates a hash-addressed Canonical Repair Packet with stable issue IDs and carries it unchanged to the target stage.
3. The target API receives current accepted authorities plus role-tagged immutable repair evidence: the complete verdict and, for a revision target, the exact failed artifact baseline. It writes the Repair Receipt's issue classifications, revised-artifact references, change kind and substantive explanation. The engine supplies the mechanical identity and hash bindings; the model does not calculate file hashes.
4. Local code verifies transport identity and exact before/after payload bindings at artifact acceptance, then persists the transaction. A no-change result preserves the prior authority and pending repair without spending a scientific return or requesting that the model change its judgment.
5. The originating API gate rechecks the revised result. An explicit pass closes the transaction; another failure remains a failure and follows the gate's independent repair budget.

Persisted stage-specific repair snapshots are never activated by filename alone. They must match the active packet identity and hash, its target and attempt, the current upstream-authority fingerprint, and, after target completion, the matching Repair Receipt.

New repair bindings use the versioned `autophysicist-repair-target-payload-v1` domain: a declared target-authority bundle, excluding receipt self-reference and documented engine-owned presentation/instance metadata. It is not the PDF hash or the raw API-response hash. Each bound file also retains its byte count and raw SHA-256 for exact provenance. Missing or incorrect model-authored payload-hash echoes do not create extra model calls; explicitly foreign repair IDs or packet hashes remain invalid. Historical accepted receipts are preserved as their original version, not retroactively rewritten.

The exhausted candidate-board branch has an explicit no-target terminal. When no valid central selection exists, `continue` / `1` holds the checkpoint; it never picks a rejected candidate or silently regenerates the board. An explicit `close` / `internal closure` creates an immutable engine-owned `internal_report_closure` control record with the exact failed board, decision and evidence identities. This is not a model-authored scientific Final Report and grants no manuscript or submission authority. Closing requires no model credentials. `rerun` / `2` explicitly reopens the recorded API repair with a model, preserves the exhausted budget and the old terminal record, and cannot be replayed by automatic recovery. The navigator and current-results cards distinguish this internal closure from completed downstream science; historical downstream files remain on disk but cannot advertise current journal readiness. Eligible reserve/constituent boards continue through normal API-authored selection.

Between target revision and originating-gate recheck, unrelated stages receive a compact hash-addressed repair lineage rather than a recursive copy of the complete failed verdict or baseline. The target stage and the originating recheck still receive the complete exact packet. Automated repair evidence is not duplicated as free-form feedback, and no scientific content is rewritten locally.

Code Generation repairs add one transport invariant: before any downstream reset, the failed API-authored Python package, execution record, API-declared or runtime-recorded outputs, and API verdict are frozen as immutable hash-addressed evidence. Unrelated files found in a shared run directory are not promoted into repair context. All package and module calls receive the active repair packet and this evidence set, and a historical code checkpoint may be reused only when it was accepted under the identical repair-packet hash.

Recording the API Repair Receipt does not end this lineage. The repair-packet hash remains attached to Code Generation inputs, checkpoints, and the accepted package until the originating validation gate rechecks the revised result.

Within one generated package, each accepted module is also an exact dependency artifact. Semantic chunk calls receive the source bytes of declared direct dependencies under canonical module artifact IDs, while research evidence continues to resolve through the session Artifact Store. API-returned module paths are resolved against the package dependency set instead of being treated as unrelated stored-artifact IDs.

Historical verdict bodies remain immutable, version-scoped evidence. IDs inside them refer to the originating artifact revision unless the current API-authored authority explicitly preserves the same ID and meaning. The current request's authority artifacts define the current object registry, and an absent stage-local revision note never disables the active canonical repair transaction.

The active packet is visible in Stage Navigator and its Packet/Receipt files are available in Artifact Actions. Session persistence merges repair history monotonically so a stale background writer cannot lose or reopen a repair.

## 13. Quality and termination

Derivation Review, Computation Review, Evidence Synthesis, and Manuscript Review evaluate scientific support rather than file existence alone. Journal-Fit Review performs the final venue-fit classification from those accepted findings. Internal equation, algebra, code, and numerical self-checks strengthen the artifacts submitted to the independent reviews but are not separate workflow gates.

Derivation Execution receives the complete source package, Source Manifest, Source Formula Ledger, unified Research Contract, accepted Data Intake Validation, and selected Derivation Plan. If Data Intake Validation explicitly accepted an external scholarly source as equation-level or premise-level authority, the orchestrator mechanically matches its stable identifier to the registered full-text provenance manifest and includes the exact text representation. This matching is transport and provenance work only: the API selected and accepted the authority, while local code neither chooses relevant literature nor interprets its science.

Derivation Review independently compares the current Derivation Execution with the complete source package, Source Manifest, Source Formula Ledger, unified Research Contract, accepted Data Intake Validation, selected Derivation Plan, and the exact accepted scholarly authority representations used by Derivation Execution. Its load-bearing audit records whether each premise or step was derived in the current artifact, adopted from an exact source authority, or asserted without proof. As a pre-computation gate it verifies that every analytic claim needing numerical support has an executable benchmark, range, convergence, and domain-check obligation; it does not require downstream numerical results to exist before Calculation-Need Check and Program Execution. All Derivation Review routes use one shared machine enum across the prompt, parser, persistence, and router.

The manuscript may claim only what survives reconciliation with the exact evidence. A validated negative requires the precommitted scientifically relevant region, sufficient sensitivity and identifiability, validated implementation, controlled uncertainty, and an actual exclusion or bound; failure to detect, underpowered evidence, non-convergence, or unvalidated output remains inconclusive. After result access, analysis of already exposed evidence cannot be relabelled prospective by versioning. Final Report may contain unresolved limitations after an explicit operator continuation, the documented Auto Research caveated-forward policy, or an API-authored pass. A clean compile, completed workflow, or generated PDF is not proof of journal readiness.

Computation Review and Manuscript Review distinguish local visual evidence from textual or mechanical evidence. Preview images remain available to the operator but are never attached to a model request, so API-authored direct visual readiness remains explicitly unresolved. Mechanical preflight separately records author/email/affiliation presence, acknowledgments, placeholders, citation/compile facts, and every declared graphic path; only the API decides the scientific or submission consequence of those non-visual facts.

A run may close with a `submission_candidate` without being `submission_ready`. Readiness is an uncompensated vector bound to the exact candidate-bundle hash; every required dimension must be ready, every mandatory human obligation must have a current hash-bound `clear` receipt, and no open or invalidly scope-mitigated blocking risk may remain. Terminal records are immutable snapshots. Later human receipts append versioned Submission Readiness Records; an adverse scientific finding starts a new run lineage at the owning gate instead of rewriting the terminal.

Chat summaries may abbreviate long lists for readability only when they state the complete count and point to the lossless artifact. Local code may remove exact duplicate warning text, but it must not classify, merge, rank, or suppress distinct scientific warnings.

Architecture and prompt audits must also ask whether any stage, schema, handoff, fallback, token policy, local check, or interface instruction unnecessarily limits the scientific ambition, completeness, validation depth, or manuscript quality that the evidence could support. Any such limit is reported to the operator and removed through a domain-neutral root correction rather than hidden, tolerated for convenience, or patched for one paper.

## 14. Maintained documentation

- `autophysicist-design-charter.md`: non-negotiable design contract.
- `autophysicist-architecture-overview.md`: this canonical architecture description.
- `README.md`: installation and user workflow.
- `autophysicist_workflow_prompts.txt`: generated prompt audit; regenerate with `npm run export:prompts`. A stale catalog fails `npm run check:prompts`, which both the root `npm run check` and `npm --prefix server run check` run.
- `codex-live.md`: local Codex Live relay operation.
- `workflow-definition.json`: canonical machine-readable workflow registry.

New architecture principles belong here or in the charter, not in ad hoc run notes or new overlapping design documents.

## 15. Code map

Start inspection from the smallest authority that owns the behavior:

- `workflow-definition.json`: canonical stage order, labels, phases, and generated documentation sections.
- `server/src/services/orchestrator.ts`: workflow transitions and stage-call coordination. Keep domain reasoning out of this file.
- `server/src/services/workflowPromptInput.ts`: stage-scoped input selection and call-input manifests.
- `server/src/services/workflowArtifactStore.ts`, `workflowArtifactResolver.ts`, and `scientificStatePack.ts`: immutable artifact registration, exact reads, and compact scientific state.
- `server/src/services/storage.ts`, `sessionMigrations.ts`, and `workflowNavigatorProjection.ts`: persistence, schema evolution, and the UI-facing workflow projection.
- `server/src/services/programPlanningHandoff.ts`, `programDataPreparation.ts`, `programExecutionArtifactStaging.ts`, and `computationReviewEvidence.ts`: the program branch's mechanical handoffs and execution evidence.
- `server/src/types.ts`: durable server contracts. `src/types.ts` contains the browser-facing projections.
- `server/src/index.ts`: HTTP endpoints and request plumbing; scientific workflow logic belongs in services.
- `server/src/services/workflowRequestReceipts.ts`: durable command identity for message/workflow POSTs. A completed same-payload replay is passive; interrupted or conflicting command identities require checkpoint inspection before an intentional new command.
- `server/src/services/modelCredentialOrigin.ts`: stored credential reuse is bound to the configured URL origin; moving to a new service requires explicit credentials or removal of the old credential.
- `server/src/services/serverStartup.ts`: exclusive listener ownership and the starting/ready/failed HTTP boundary; initialization cannot race another backend instance.
- `src/App.tsx`, `src/api.ts`, and `src/index.css`: interface composition, server calls, and presentation.
- `tools/export-workflow-prompts.mjs` and `tools/sync-workflow-docs.mjs`: generated prompt audit and workflow-document synchronization.
- `server/tests/workflowArchitectureContracts.test.ts`: compact architecture regressions for retired stages and governing boundaries.

Before changing a workflow stage, update its owning service and tests, then run `npm run export:prompts`, `npm run sync:workflow-docs`, `npm run check`, `npm --prefix server test`, and `npm run build`.
