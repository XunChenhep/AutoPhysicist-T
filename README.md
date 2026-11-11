# AutoPhysicist

This source snapshot is the `v0.1.0-rc.1` release candidate. The runnable workflow is the 25-stage lightweight flow, version `1.5.9`. Existing v4 tasks are available in Projects for read-only access to their history and artifacts.

New lightweight tasks save their durable files under the running application's `output/runs/<taskId>/`. Historical tasks in `app-data/lightweight/tasks/<taskId>/` remain in place and readable; no automatic migration or rewriting is performed. Shared model configuration and source caches retain their existing locations.

AutoPhysicist is a local web application for running an agentic physics research workflow from reference intake to manuscript export.

Testing a fresh download? Start with the [Windows quick start](#quick-start-on-windows).

The [lightweight forward charter](docs/autophysicist-design-charter.md) governs the lightweight workflow. Its 25 stages use file-based handoffs and current-stage revisions. The [archived v4 construction charter](docs/archive/autophysicist-design-charter-v4-forward-2026-09-23.md) documents the original v4 controller. Scientific quality is evaluated separately from startup and workflow delivery.

The owner-approved lightweight interaction (AP-UX-001, updated 2026-10-21) uses ChairAI as the sole normal-page model selector, with no User goal, Pause after, Run settings or Usage row. Auto off: `1` completes one stage and waits; `2` preserves history and redoes the latest eligible delivery, then waits. Auto on advances normally. Backend guards, cumulative accounting, raw records, historical settings and existing technical recovery remain; removing a display does not remove a limit or certify scientific quality.

Start with the [execution plan](V4_EXECUTION_PLAN.md) and [preparation / acceptance checklist](docs/v4-preparation-and-acceptance.md). The [architecture overview](docs/autophysicist-architecture-overview.md) separates the new target from the inherited implementation. Historical smoke reports and legacy compatibility tests are not v4 scientific or forward-only acceptance evidence.

The independent v4 defaults are web **5174**, backend **8788**, relay **9803**, with a separate browser-cache namespace. `shared/local-runtime.json` owns these defaults. No v3 sessions, credentials or scientific environments are automatically imported.

For source-only GitHub preparation, use the [release and clean-clone guide](docs/v4-release-and-clean-clone.md) and the [capability matrix](docs/v4-release-capability-matrix.md). The source package includes the original English App, server, shared policies, templates, tests, documentation and CI. Private projects and credentials are deliberately separate. A local clean-clone receipt is not a remote GitHub Actions result or scientific acceptance.

## Original v4 Controller and Historical Notes

The following v4 controller and lab notes document earlier development profiles. This release uses the lightweight workflow for new projects and research operations.

Charter 4.1.8 adds a creation-only response-recovery capability: one existing same-stage format correction remains dispatchable after a complete rejected answer within the fixed bounded envelope; rejected diagnostics retain their unaccepted identity. New plans can predeclare supplementary illustrations with verified numerical sources and explicit unreviewed-visual limitations, without pretending unread figures were validated. Historical protocols, records, fixed capacity/quotas, execution and the original UI remain unchanged. See the [repair and verification boundary](docs/v4-response-recovery-2026-09-13.md).

Charter 4.1.7 fixes execution-evidence reading of legitimate uncontracted files (`outputId: null`), including runtime caches. Such files remain intact in receipts and context, with complete-text hash and byte checks; they are not numbered scientific reading units. Invalid identifiers and duplicate numbered outputs still fail validation. Execution inventory, security checks, budgets, immutable records and the UI are unchanged. See the [repair checkpoint](docs/v4-execution-reading-recovery-2026-09-12.md).

Charter 4.1.6 repairs the contribution full-text handoff without new stages, scientific schemas, quotas or UI panels. A context-saving reading route must fit the complete reading-and-judgment budget before replacing an already admitted direct request. Otherwise the direct path remains available, or an explicit not-read inventory supports a bounded API-authored judgment; missing reading is never fabricated. Exact provider length rejection has a narrow evidence-preserving fallback, not a second risk probe. arXiv source acquisition has one shared, bounded rate-limit recovery per operation. See the [repair and verification record](docs/v4-ncc-reading-recovery-2026-09-12.md); historical sealed tasks remain unchanged and a new live trial is still required.

The original v4 workspace supported title/authors, source upload, arXiv intake, model selection, user instructions, one-step turns, bounded Auto Research, pause/resume/stop, evidence attachments, execution configuration, and accepted-artifact JSON/PDF exports. Auto Research and External Data Acquisition defaulted to **Off** in v4 drafts. Existing v4 records can still be opened and inspected from the lightweight workspace.

The automatic transport calls the selected registry model against the same exact saved request and validators as manual submission. A durable single-dispatch claim precedes HTTP; raw responses precede parsing. Recovery reuses recorded bytes or reports an unknown outcome, never silently resends the same attempt. API errors do not silently switch models, shrink capacity, fabricate science, or reset spent allowances. Each new API operation and scientific program run has a **30-minute** default execution limit, extended only by an explicit user +30m/+1h action. Outer connection grace and manual handoff validity do not grant additional working time.

External Data Acquisition On permits bounded public literature retrieval from explicit user searches (`/search arxiv <query>` or `/search inspire <query>`) and eligible API-authored tool requests. Returned search/abstract evidence is not a claim of exhaustive literature or complete full text. Tool requests must bind the exact prepared input and admitted operational permission; retrieval receipts are immutable and separate from scientific conclusions. A one-step turn does not automatically spend a second model call after retrieval. See the [restoration checkpoint](docs/v4-original-function-restoration-2026-09-08.md) for the verified scope and limits.

Charter 4.1.5 adds exact DOI retrieval only to explicitly enabled contribution evidence in newly bound complete sessions: the existing full-text batch can mix arXiv IDs with canonical DOIs for uniquely identified public INSPIRE-hosted PDFs. It is not a general publisher/full-text connector, and Data Auto Acquisition retains its existing arXiv download scope. All six possible batch entries share one of the same four task retrieval operations. New requests show the durable task retrieval balance and offer no retrieval tools after exhaustion; existing evidence reading has its separate unchanged limits. Old sessions, permission records and prepared requests are not upgraded. Limited-report PDF export can safely remove exact duplicate display text without changing the saved report or old exports. See the [change and verification record](docs/v4-post-final-hardening-2026-09-12.md).

As explicitly chosen for v4, accepted evidence cannot be deleted and stages cannot jump back upstream. Removing draft files and recoverable project archiving remain available. Scientific insufficiency is handled by the bounded stage-local policy and honest narrowed/terminal outcomes, not by mutating accepted history.

The server rejects every legacy scientific HTTP route with `410 V4_LEGACY_API_DISABLED` before request parsing or scientific handlers, including routes addressed to old non-v4 session IDs. The old workflow-control handler and legacy automatic heartbeat are removed. Shared model management, settings, health, and runtime inspection remain available; pause/resume and sealed execution-receipt recovery remain v4 operations, not upstream reruns. Historical implementation modules are retained only where shared components or regression references still depend on them.

Every model uses `shared/model-capacity.mjs`: **1,000,000 total context tokens**, **384,000 maximum output tokens**, and **32,000 safety tokens**, leaving at most **584,000 input tokens**. This is not an independent 1M input plus 384k output promise. The application fixes these request values; it cannot make a provider support them. Credentials and actual provider compatibility must be configured and tested separately.

### Complete human-mediated API validation

The earlier `manual-research-v1` control lab was available at `?v4ControlTest=1`. It bound all 25 scientific stages to their complete structures, including exactly five ideas, selection of one or two-to-three of that board, an atomic target/novelty/claim-evidence contract, explicit scope consequences, calculation/no-calculation branches, and an authored Final Report.

Primary source upload supports bounded PDF or multiple original TeX files; immutable blobs avoid duplicating original bytes in every revision. Original TeX characters remain exact; PDF text extraction does not certify visual equations. Source and response limits are explicit, complete requests are checked against the fixed project capacity, and nothing is silently truncated. Manual request/stage/task deadlines are fixed at creation: 24 hours / 48 hours / 14 days, not HTTP timeouts. Historical requests retain their original capacity receipts; offline synthetic fixtures retain their explicit diagnostic bounds.

Literature search receipts, documents and data can be explicitly attached as operator-supplied evidence. This does not claim the application actually queried an external service. A pending request may be explicitly superseded for new evidence, keeping its spent reservation and using the bounded artifact-access allowance on the replacement. Repeated reads/submissions cannot renew limits.

Task Start/Continue or explicitly enabled Auto runs the accepted program when needed, without per-run user approval. The original workspace's existing interpreter and workspace are reused; configuration and diagnostic APIs remain available without extra Program Execution or Separate Execution Approval panels. `AUTOPHYSICIST_V4_PYTHON` remains a compatibility option for existing journals. Exact code/input hashes and the first-run configuration are pinned so changing a path cannot reset a spent execution allowance. There is no automatic dependency installation or inherited environment of secrets. **This is host execution, not a security sandbox**; task intent does not authorize arbitrary host commands, dependency installation or network access. A completed journal includes exact captured outputs/logs, and `execution/admit` recovers sealed evidence after restart without rerunning. Pause/stop also interrupts the owned calculation; failure to confirm interruption is disclosed. Refresh and restart never launch a calculation. Future backend work must preserve the original English display unless the user explicitly requests a visual change.

Read the [stage/operator guide](docs/v4-manual-research-stage-guide.md) and the [current readiness checkpoint](docs/v4-manual-fullflow-readiness-2026-09-08.md). Scientific outcomes remain `publicationReady: false`. Passing fixed offline tests is not evidence that arbitrary weak APIs work, that literature is exhaustive, or that a paper is journal-ready. Starting an actual paper validation is a separate explicit next action.

The following phase sections describe the historical capabilities of those narrower profiles; their immutable checkpoint receipts are not rewritten as current full-flow evidence. Current workflow definition: `v4-forward-validation-4`.

## Phase 2: isolated forward-controller simulation

The new control kernel is available through `?v4ControlTest=1` (with a running v4 server: `http://127.0.0.1:5174/?v4ControlTest=1`). This separate page does not load the legacy research App. Creating, advancing, pausing, recovering and stopping a simulation are explicit actions; initial loads and refreshes only read state.

The mock-only `/api/v4` entry uses `app-data/v4/sessions`, immutable revision journals and the additive `forwardWorkflow` contract in `workflow-definition.json`. Its 25-stage test chain covers bounded stage-local correction and honest terminal records. Legacy session routes reject v4 session identities; no real model adapter, source retrieval or generated-code execution is connected. Simulation outcomes always have `publicationReady: false`; request counts are not token/cost measurements.

See the [phase 2 checkpoint](docs/v4-phase2-controller-checkpoint-2026-09-08.md) for verified behavior and remaining work. **Formal scientific runtime adoption remains pending.** The inherited prompts/catalog and scientific engine below are still migration references, not the new mock protocol or approval to run real research.

### Phase 3A: offline Source → Literature lab

The same isolated control page now offers an explicitly synthetic Source lab. It accepts only the built-in test fixture, not user paths, paper text or credentials. Reference Intake is mechanical (zero provider calls); Digest, Ledger and Literature normally use three simulated JSON calls in total. The alternative unknown-interpretation scenario remains honest about missing science; a one-time Ledger format fault spends one format retry, not a scientific repair. The profile stops after Literature, before Idea Generation, including after refresh/recovery or repeated commands.

Source artifacts reuse the real JSON/fidelity validators. Complete prepared input, template, source identity, hashes and declared test-capacity budget are stored before dispatch and reused on recovery. No live literature retrieval is performed: an unqueried inventory is not zero search results or a novelty pass. These fixtures are not evidence of actual weak-model reliability, token prices or journal readiness.

Accepted Source JSON can be explicitly rendered as local PDF/TeX/text views. This separate presentation journal never rewrites scientific authority or calls a model. A failed view retains its JSON, text and logs; only explicit bounded retries can recompile (three attempts per authority, 120 seconds each; renderer upgrades do not renew the allowance). Page refresh only reads. PDF/text exports carry a simulation warning; safe math previews coexist with exact literal transcription, and Unicode preview limitations are reported. See the [phase 3A checkpoint](docs/v4-phase3-source-checkpoint-2026-09-08.md) for measured tests and visual QA.

Phase 3A used `v4-forward-mock-2`; its retained receipts are historical and are not silently migrated.

### Phase 3B-1: provided text/TeX and durable manual handoff

The isolated page also accepts one explicitly uploaded UTF-8 text/TeX file and an operator-declared model ID. Context, output and safety capacities use the fixed project policy and cannot be edited in the form. Raw bytes, complete decoded text, chunk coverage and identity declarations are preserved. No URL, server path, PDF, archive, credential or automatic source replacement is accepted. Declared DOI/arXiv/version metadata is not network verified.

Intake is local; subsequent steps save a complete request packet and pause. Downloading/refreshing is read-only. An explicit manual submission binds the attempt, input fingerprint and exact prompt hash; raw bytes and optional operator-reported usage are persisted before validation. Identical submissions are idempotent; different answers cannot overwrite an attempt. The application does not invoke a real provider. Reserved manual request slots are not measured external HTTP calls; missing tokens and costs remain unknown. Format repair remains separate from scientific correction.

This first segment keeps a 64 KiB complete source-seed limit (raw base64, text and metadata together), 128 KiB response limit and fixed five-minute request deadline. Capacity overflow fails before reservation, with no truncation or hidden larger model. Long papers, PDF/multi-file source extraction and autonomous providers are not yet supported. The source profile stops after limited-evidence Literature, before Idea. The production profile accepts only an exact `no_live_retrieval` receipt; the new bounded retrieval port is an offline injected-adapter test, not a live connector or durable retrieval engine.

Phase 3B-1 used `v4-forward-mock-3`; old definition-bound simulations fail closed instead of being silently upgraded. Scientific runtime adoption remains pending. See the [phase 3B-1 checkpoint](docs/v4-phase3b-manual-source-checkpoint-2026-09-08.md) for that historical profile's evidence and limits. The prior PDF renderer is unchanged; no new visual QA claim is made for arbitrary uploaded sources.

## Project Output Rules

- Executable research programs must be plain Python files (`.py`).
- Generated figure assets must be PDF files (`.pdf`).
- Notebook input can be parsed only for legacy compatibility; notebooks are not official workflow outputs.
- Scientific machine artifacts and manuscript content must be model-authored or manually supplied as API-authored content. Local code may save, render, compile, validate, hash-bind, and record paths. Source Digest and Source Formula Ledger each normally need one JSON-only API call; their TeX/PDF views are rendered deterministically from the accepted JSON, and the manual/API channel likewise needs only those complete JSON objects. Local code must not fabricate source-specific scientific claims, equations, manuscript prose, data, or review decisions. A complete Source request that exceeds the selected model's declared context window fails safely instead of being semantically compressed into authority.

The inherited engine currently exposes the following stages (stage names alone do not prove forward-only routing):

<!-- AUTOPHYSICIST_WORKFLOW_START -->
```text
Reference Intake
-> Source Resolution / Source Digest
-> Source Formula Ledger
-> Literature Survey
-> Idea Generation
-> Novelty Context Check
-> Idea Selection
-> Research Contract
-> Data-Need Check
-> Data Contract
-> Data Auto Acquisition
-> Data Intake Validation
-> Derivation Plan
-> Derivation Execution
-> Derivation Review
-> Calculation-Need Check
-> Programming Plan
-> Program Data Preparation
-> Program Execution
-> Computation Review
-> Evidence Synthesis
-> Manuscript Draft
-> Manuscript Review
-> Journal-Fit Review
-> Final Report
```
<!-- AUTOPHYSICIST_WORKFLOW_END -->

When the API-authored Calculation-Need Check returns `no_calculation_required`, AutoPhysicist skips the complete programming, execution, figure-output, and Computation Review branch and proceeds directly to Evidence Synthesis. The absence of program artifacts is expected on that route and is not itself an evidence gap.

This list is generated from `workflow-definition.json`. Change the registry and run `npm run sync:workflow-docs`; do not maintain a separate stage order in this file.

Idea Generation produces exactly five distinct, structurally complete candidates. After every candidate receives the bounded title-and-abstract Novelty Context assessment, Idea Selection authorizes one final target: either one candidate unchanged or a coherent, minimal combination of two or three eligible candidates. A combination is one unified project rather than a bundle, preserves every constituent's novelty risks separately, and must pass a consolidated-target novelty recheck before the Claim-Evidence Contract or any later stage can advance.

The interface can pause after each stage for manual review or advance automatically when Auto Research is enabled. Local execution of newly API-authored Python is the deliberate exception: automation stops for explicit code review and execution approval.

Auto Research defaults to **Off**, so a new v4 project pauses for inspection. External Data Acquisition also defaults to **Off** in v4 and must be explicitly enabled for public retrieval. The inherited v3 default was On; it is not the current v4 permission. In either mode the source paper is a scientific seed rather than a closed project boundary, and verified public literature may supply theory authority. External numerical datasets still require explicit provenance and Data Intake Validation; a literature-search connector does not supply a general numerical-data acquisition engine.

## Quick Start on Windows

1. On GitHub, select the `release/v0.1.0-rc.1` branch and choose **Code → Download ZIP**. Extract the entire ZIP into a new folder. Open the extracted project folder containing `start_autophysicist.exe`.
2. Install [Node.js](https://nodejs.org/) and [CPython](https://www.python.org/). Use **Node.js 24.16.0** for the tested release profile (minimum 20.19) and **CPython 3.14.5 for Windows x64**. Make `node`, `npm` and `python` available on PATH.
3. Double-click **`start_autophysicist.exe`**, which uses the AutoPhysicist icon from the web app. After the homepage opens, **New Project** creates a lightweight project with an `lw-` ID and makes no model call. From a terminal, `.\start_autophysicist.bat` starts the same release.

The Windows launcher is unsigned. If Windows prompts about the downloaded executable, `start_autophysicist.bat` is also available in the extracted folder.

The launcher checks the frontend, backend, and Codex Live relay and reuses services
belonging to this project. The first launch can take several minutes while it
creates the project `.venv`, installs the locked dependencies and builds the app.
An internet connection is needed for those downloads. An existing `.venv` is
checked and preserved. Repeated clicks wait for the same launch, and the launcher
reports port conflicts with other projects.
The browser opens after the services and the frontend-to-backend connection are
ready (up to 120 seconds after setup):

```text
http://127.0.0.1:5174
```

Newly started services run in the background, so you can close the launcher
window. Keep any older server window open if the launcher reused that service.
Startup diagnostics and each new service's output/error logs are under
`.runtime/startup/`; a failed launch prints the log location instead of opening
an unusable page. Initial page loading retries temporary connection failures and
offers **Retry connection** if the server remains unavailable. These retries
only repeat initial reads, never workflow actions or model calls.

For a read-only environment or startup check, open PowerShell in the project folder:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\check_environment.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\start-autophysicist.ps1 -CheckOnly
```

Use `-NoBrowser` to start or reuse services without opening a browser, or
`-StartupTimeoutSeconds 180` to allow a slower machine more readiness time.
The same switches can be passed to `start_autophysicist.bat`.

### Reproducible GitHub clone / release

Publish the source, both lockfiles, workflow definition, shared capacity policy and generated release-contract files together. Do not publish `app-data`, model credentials, `.env`, research outputs or local environments. A source clone is not an automatic migration of a paused research task; use the separate migration guide for that.

On a fresh checkout, install the locked frontend and backend dependencies, then verify and build the same checkout:

```powershell
npm ci
npm --prefix server ci
$env:AP_LW_SOURCE_ONLY_TESTS = 'true'
npm run verify
```

Source-only verification, including GitHub CI, reports three private historical-archive comparisons as skipped. The other tests in those files use shipped or synthetic fixtures and still run. To include the archive comparisons in a local engineering run, set `AP_LW_LEGACY_FIXTURE_REPOSITORY` to the absolute repository root containing the original M0/M1 archives, or run from that root without the source-only flag.

After intentional source changes, run `npm run export:prompts`, `npm run sync:workflow-docs`, and `npm run release:prepare` before verification. Check in the resulting generated files with that source change. CI checks freshness and runs verification on Windows and Linux. A local pass does not claim the remote CI job has run.

The frontend and compiled backend embed separate identities over the same source, workflow and capacity policy. Startup checks their agreement; mismatched browser writes are rejected before mutation. The launcher preserves an old running process and reports a mismatch instead of silently mixing versions. Pause safely, rebuild, intentionally restart the v4 services, and reload the browser to adopt changes. Portable identity normalizes Windows/Unix line endings and excludes absolute installation paths. It does not prove that an external API, Python environment or TeX installation behaves identically on another machine.

The normal launcher now also pins the **original frontend's complete built files** in a verified in-memory snapshot. Editing source or building the next release does not block or replace the running page. Each build emits `dist/frontend-snapshot-manifest.json`; startup verifies every listed byte and caches the exact release under `.runtime/frontend-snapshots/`. A missing frontend may recover only a verified snapshot matching the running backend. A missing or damaged matching snapshot is reported without overwriting services or research. This preserves the original English interface; it is not a second UI. Browser/backend release mismatches still reject writes.

Normal research launches use a freshly compiled backend with **no automatic code
reload**. A missing backend is built before it starts; a build failure is reported
instead of launching an older build or falling back to hot reload. This keeps
source edits from restarting an in-flight model call. Startup logs name the
requested mode and the actual backend mode when process identity can establish it.
Existing healthy services are still reused: choosing stable mode does **not**
replace an already-running development backend. Finish or safely pause its task
before an intentional restart to change modes or adopt code changes.

For backend development only, request hot reload explicitly:

```powershell
.\start_autophysicist.bat -BackendMode watch
```

For frontend hot-reload development only, use `-FrontendMode dev`. That explicit Vite mode retains the strict source-change guard; long research runs should use the default stable frontend and backend.

`npm run dev` also remains a development/hot-reload command. Use the normal
launcher for long research runs; do not use file-triggered restarts as workflow
recovery. A stable backend is a compiled-code snapshot, not a frozen copy of data
or runtime configuration files.

Backend API:

```text
http://127.0.0.1:8788
```

### Workflow timeout configuration

The current v4 single-operation policy is fixed at 1,800,000 milliseconds (30 minutes) in `shared/workflow-timeouts.mjs`; only explicit user extensions increase a running operation's effective deadline. The following compatibility environment variables describe outer technical transport envelopes, not permission to exceed that operation deadline.

The workflow step, browser/server request, and Codex Live relay timeouts use the
single policy in `shared/workflow-timeouts.mjs`. All configured values are
base-10 integer **milliseconds**:

- `AP_WORKFLOW_STEP_TIMEOUT_MS` defaults to `1800000` (30 minutes).
- `AP_REQUEST_TIMEOUT_MS` defaults to `2100000` (35 minutes).
- `AP_LIVE_RELAY_WAIT_MS` defaults to `2100000` (35 minutes).

The request and relay values must each be at least the workflow-step value plus
`300000` milliseconds. Startup fails with a configuration error when a value is
fractional, uses an implicit unit such as `30m`, is below 60 seconds, exceeds
Node's timer ceiling, or violates that safety margin. If the workflow-step value
is increased and an outer value is omitted, the outer default grows
automatically to preserve the margin.

Use [.env.example](.env.example) as a value template. It is not loaded
automatically: set the variables in the PowerShell or launcher environment that
starts `npm run dev`. The relay's one-off `--wait-ms` option overrides
`AP_LIVE_RELAY_WAIT_MS` but is subject to the same validation.

### Execution and workspace safety

- New sessions never use the source repository or private `app-data/` directory
  as their model-visible workspace. A legacy root-workspace setting is redirected
  to the ignored `research-workspace/` directory for new sessions; existing
  session artifact pointers remain unchanged for auditability.
- Session `GET` requests are passive reads. Resuming Auto Research requires the
  explicit Resume action (`POST /api/sessions/:id/auto-research/resume`). Merely
  opening the UI cannot restart an old task.
- Primary-model `run_terminal` is disabled unless the operator explicitly sets
  `AP_ALLOW_UNSANDBOXED_MODEL_TERMINAL=true`. File tools enforce lexical and
  real-path workspace boundaries and hide private app data, credentials, keys,
  and link-based escapes.
- API-authored Python packages pause with Auto Research off before any local
  Python syntax or execution process. The server records the selected program
  ID and an exact SHA-256 over every executed Python path and byte. Workflow
  `continue` creates a durable user receipt only for the already displayed
  pair; the manual endpoint must explicitly echo both values in its `approval`
  object. Changing the package invalidates the receipt. For unattended use,
  run the server under a disposable low-privilege account or container with an
  appropriate network policy.

For moving the source tree or an exact paused workflow to another computer,
read [MIGRATION_AND_DEVELOPMENT.md](MIGRATION_AND_DEVELOPMENT.md).

## Model Setup in the Web UI

Open **Models** in the sidebar and add an OpenAI-compatible model using the model ID, base URL and API key supplied by your provider.

This historical Kimi / Moonshot entry illustrates the fields:

```text
Model label: moonshot-v1-32k
Model ID: moonshot-v1-32k
Base URL: https://api.moonshot.cn/v1
API key: your own Moonshot API key
```

The API key can be entered in the GUI. Local saved model settings are written to `data/models.json`, which is ignored by git.

All user-facing API entry points now use the fixed policy in `shared/model-capacity.mjs`: 1,000,000 total-context tokens / 384,000 maximum-output tokens / 32,000 safety tokens, leaving 584,000 input tokens when the complete output reserve is retained. Registry overrides and hand-entered startup capacities do not change this policy. This is an application standard, not proof that every provider supports it; an actual provider rejection is still reported honestly. Historical manual sessions retain their original receipts unless the fixed policy is explicitly adopted at an idle paused checkpoint; no old response, scientific result, request count or deadline is rewritten. Do not use this policy to claim weak-API readiness.

Model image input is disabled project-wide. Uploaded images and generated figures may still be preserved as local evidence and referenced by path or extracted text, but AutoPhysicist does not send image content to any model provider.

### Inherited Context Handling — not v4 adoption evidence

- A complete stage-scoped API call is the default whenever its input and output fit the project-wide 1M-context/384K-output budget.
- Lossless chunking and API-authored checkpoints are used only for a measured token overflow or a genuine provider length limit; AutoPhysicist never applies a silent first-N truncation.
- Derivation Execution contains equation locking, algebra construction, algebra self-audit, and the finished derivation. Program Execution contains complete Python authoring, internal numerical validation, any necessary expansion, local execution, and output collection. These responsibilities do not appear as extra navigator stages.
- Either merged stage may use at most one conditional internal continuation for a genuine transport or capacity limit. This continuation is not a scientific repair and does not create another workflow stage.
- Files remain hash-addressed and available on demand through the Artifact Store. Every call writes an auditable `call-input-manifest.json`.
- The legacy controller still uses Canonical Repair Packets, receipts and upstream restoration. These paths remain only as a tested compatibility baseline; the new controller must make them unreachable for v4 sessions before advertising forward-only operation.
- Dual-output stages structurally validate required machine fields and current-call artifact coverage before LaTeX serialization. Missing structure is returned to the API once; local code never fills scientific content.
- Idea candidates and the selected Research Contract expose their complete load-bearing dependency graph, evidence routes, failure consequences, feasibility verdict, fallback, and retarget trigger before expensive downstream work begins.
- Model requests are text-only. Computation and manuscript reviews retain rendered previews, hashes, paths, and mechanical facts for operator inspection, while API-authored findings explicitly keep direct pixel inspection unavailable.
- Canonical PDFs are compiled to pending files and promoted only after validation, so a failed rerun preserves the last accepted artifact.
- The v4 target does not use an exhausted repair quota as scientific approval. It proceeds only with independently valid remaining work, reaches an evidence-insufficient / invalid-premise conclusion, or records a separate technical stop when no scientific verdict is available.
- The inherited navigator still exposes repair state. Its controls and the manual/API endpoints must migrate together; changing documentation cannot disable those actions.

See the architecture overview for the inherited evidence/repair implementation, and the v4 charter for the replacement rules. The two are deliberately labeled by implementation status.

## Offline Development Verification

Install both locked Node.js dependency trees, then run the same gate used by CI:

```powershell
npm ci
npm --prefix server ci
$env:AP_LW_SOURCE_ONLY_TESTS = 'true'
npm run verify
```

On Windows development checkouts, enable Git's long-path support once so deeply
nested ignored research artifacts cannot break diagnostic status scans:

```powershell
git config --local core.longpaths true
```

`verify` checks dependency consistency, lint, generated workflow documentation
and prompt-catalog freshness, frontend/backend types, all backend tests, and both
production builds. It does not call a model provider, execute API-authored
research code, or deploy. A Python interpreter is required for trusted synthetic
execution tests; LaTeX is not required for this unit gate. Actual PDF compilation
and functional browser checks are separate release gates. CI is configured to
exercise clean copies; only a completed CI run establishes its remote result.

GitHub Actions runs the full source-only checks with two lightweight test
workers. The hosted logs report elapsed time separately from the 350-second
local engineering gate used by the default verification profile.

Linux CI covers source/test compatibility and synthetic PDF compilation. The
Windows quick-start above documents the installation workflow and pinned
scientific Python environment for this release candidate.

## Run a Lightweight Research Task

After starting the lightweight workflow as shown above, select **New Project**. For a research run, [configure a compatible model](#model-setup-in-the-web-ui) and select it in **ChairAI**. Provide a source in the chat composer:

- a `.tex` source file
- a reference paper PDF
- an arXiv identifier

Keep **Auto Research** off and send `1` to run one stage, then inspect its delivery before advancing. Send `2` to redo the latest eligible delivery while preserving its history. Turn on **Auto Research** to advance automatically. Starting a new project for a launch check requires no model call.

New lightweight task artifacts are saved under the extracted project folder:

```text
output/runs/<taskId>/
```

This folder is ignored by git.

## What Is Included

- React + Vite frontend
- Express + TypeScript backend
- cross-computer migration guide and environment checker
- baseline Python scientific-runtime requirements
- local PDF/text upload handling
- OpenAI-compatible model adapter
- GUI model registry
- optional human-in-the-loop `Codex Live` relay; see `docs/codex-live.md`
- lightweight AutoPhysicist workflow orchestrator
- PDF artifact rendering for workflow contracts, data checks, derivation/review artifacts, program outputs, manuscript review, journal-fit review, and final reports

## What Is Not Included

- API keys
- historical sessions
- uploaded papers
- generated outputs
- `node_modules`
- production hosting configuration

## Optional PDF Tools

For PDF export, install **XeLaTeX** and the packages listed in `environment-contract.json`. These tools are optional for launching the app and checking the workflow without PDF output. To check the PDF prerequisites, run this read-only command from PowerShell in the project folder:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\check_pdf_environment.ps1 -RequirePdf
```

## Notes for GitHub Users

This is a local application. Use `start_autophysicist.exe` on Windows or run `npm run dev` from a terminal to start the backend for file upload, PDF parsing, artifact writing, and model calls.

## License

AutoPhysicist is licensed under the GNU General Public License, version 3 or later. See [LICENSE.md](LICENSE.md).
