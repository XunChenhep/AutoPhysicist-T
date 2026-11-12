# AutoPhysicist

**AutoPhysicist v0.1.0** is the first formal release of a local application for agent-assisted theoretical-physics research. It organizes work from reference intake and literature review through research planning, derivation, computation, manuscript preparation and final reporting.

Provide an arXiv identifier, a paper PDF or TeX source, then work stage by stage or enable **Auto Research**. The application records source material, model responses, program executions and stage deliveries so the resulting work can be inspected. Scientific conclusions and manuscripts require review before submission.

Start with the [Windows quick start](#quick-start-on-windows), then [run a research task](#run-a-research-task).

## Quick Start on Windows

1. Download the source ZIP from the [v0.1.0 release](https://github.com/XunChenhep/AutoPhysicist-T/releases/tag/v0.1.0). Extract the entire ZIP into a new folder and open the folder containing `start_autophysicist.exe`.
2. Install [Node.js](https://nodejs.org/) and [CPython](https://www.python.org/). Use **Node.js 24.16.0** for the tested release profile (minimum 20.19) and **CPython 3.14.5 for Windows x64**. Make `node`, `npm` and `python` available on PATH.
3. Double-click **`start_autophysicist.exe`**. The launcher prepares the project Python environment, installs the locked dependencies and builds the application on first startup. An internet connection is needed for those downloads.
4. Open **Models** to configure your provider, then select **New Project** to begin.

The Windows launcher uses the AutoPhysicist icon. The executable is unsigned, and `start_autophysicist.bat` is also available in the same folder. From PowerShell, the batch launcher starts the same application:

```powershell
.\start_autophysicist.bat
```

The browser opens after the services and their connection are ready:

```text
http://127.0.0.1:5174
```

The launcher checks the frontend, backend and Codex Live relay and reuses healthy services belonging to this project. New services run in the background. The launcher reports a port conflict when another project is using a required port.

## Run a Research Task

1. In **Models**, configure a compatible model and select it in **ChairAI**.
2. Select **New Project**.
3. Provide an arXiv identifier, upload a paper PDF, or upload its TeX source files in the research composer.
4. Keep **Auto Research** off and send `1` to complete one stage, then inspect its delivery before continuing. Send `2` to redo the latest eligible delivery while preserving its history.
5. Turn on **Auto Research** to advance through the workflow automatically. Follow any displayed request for a decision after a technical interruption.

Creating a project makes no model call. Research requests use the configured provider and are recorded with their available usage information.

The sidebar provides **Research**, **Projects**, **Files & Manuscript**, **Models** and **Settings**. Use **Files & Manuscript** to inspect uploaded files, stage artifacts and the current manuscript. **Settings** contains the Python configuration and **Author Information**. Save author details before producing the manuscript. **Appearance** supports Night, Day and System.

## Research Workflow

The workflow has 25 stages. The required calculations, data collection and figures depend on the research question and the material available to the author model.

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

This stage list is generated from `workflow-definition.json`. Developers should update the registry and run `npm run sync:workflow-docs` when changing the stage order.

Model-authored programs and their execution outputs are saved with the task. Manuscript and reading PDFs are compiled locally when the required PDF tools are installed. A completed workflow supplies material for review, while the evidence recorded in that task determines which scientific claims it supports.

## Model Setup in the Web UI

Open **Models** and add an OpenAI-compatible model using the label, model ID, base URL and API key supplied by your provider. Select the saved model in **ChairAI**. Use the model connection check before starting a research task.

Model settings are stored locally in `data/models.json`, which is ignored by git. Encrypted saved credentials also require the local key at `app-data/model-key.bin` when migrating an installation. Keep those files together and follow the [migration guide](MIGRATION_AND_DEVELOPMENT.md).

The application checks request capacity and reports provider errors in the task. Provider context limits and response behavior still determine which requests the service can accept.

Model requests are text-only. Uploaded images and generated figures can be preserved as local evidence and referenced through their files and extracted text. Inspect figure appearance directly when reviewing a manuscript.

## Python and PDF Tools

The Windows launcher creates and checks the project's `.venv` using the locked scientific Python requirements. In **Settings**, use **Rescan Python** to refresh the available Python interpreters and inspect the selected environment.

Research tasks can execute model-authored Python when calculation is needed. Execution records include the program, interpreter, output and status. Run the application in a local environment appropriate for executing generated research programs.

For PDF export, install **XeLaTeX** and the packages listed in `environment-contract.json`. These tools are optional for launching the application. Check the PDF prerequisites from PowerShell in the project folder:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\check_pdf_environment.ps1 -RequirePdf
```

## Files and Migration

New tasks save their durable files under the running application's directory:

```text
output/runs/<taskId>/
```

This includes stage deliveries, working files, execution records, manuscript presentations and the Final Report. Model settings and shared application data retain their own local storage locations. Existing task directories under `app-data/lightweight/tasks/<taskId>/` are also readable.

The GitHub source package excludes API keys, saved research tasks, uploaded papers, generated outputs, local environments and `node_modules`. Downloading and extracting the source creates a separate installation. To carry existing tasks and settings to another installation or computer, follow [MIGRATION_AND_DEVELOPMENT.md](MIGRATION_AND_DEVELOPMENT.md).

## Startup Troubleshooting

First startup can take several minutes while the launcher prepares Python, installs dependencies and builds the application. An existing project `.venv` is checked and reused. Repeated launcher clicks wait for the same startup operation.

The local defaults are frontend **5174**, backend **8788** and relay **9803**, as defined in `shared/local-runtime.json`. If another installation owns a required port, finish or safely pause its work and close its services before starting the desired installation.

Startup diagnostics and each new service's output and error logs are under `.runtime/startup/`. A failed launch prints the log location. Initial page loading retries temporary connection failures and offers **Retry connection** if the server remains unavailable.

For read-only environment and startup checks, open PowerShell in the project folder:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\check_environment.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\start-autophysicist.ps1 -CheckOnly
```

Use `-NoBrowser` to start or reuse services without opening a browser, or `-StartupTimeoutSeconds 180` to allow a slower machine more readiness time. The same switches can be passed to `start_autophysicist.bat`.

## Development and Verification

Install both locked Node.js dependency trees, then run the verification gate:

```powershell
npm ci
npm --prefix server ci
$env:AP_LW_SOURCE_ONLY_TESTS = 'true'
npm run verify
```

On Windows development checkouts, enable Git's long-path support so deeply nested task files can be inspected:

```powershell
git config --local core.longpaths true
```

`verify` checks dependency consistency, lint, generated workflow documentation and prompt freshness, frontend and backend types, backend tests and production builds. It uses trusted synthetic fixtures. Actual PDF compilation and browser checks are additional release gates. GitHub Actions runs source-only checks on Windows and Linux.

For an intentional source change, run `npm run export:prompts`, `npm run sync:workflow-docs` and `npm run release:prepare` before verification, and include the resulting generated files with the source change. Keep the release package manifest consistent with the exported source.

The frontend and backend embed identities for their source, workflow and capacity policy. Startup checks their agreement. After a source change, finish or safely pause active work, build the new version and restart the matching services before reloading the browser.

Normal research launches use a compiled backend and frontend. For development with backend hot reload:

```powershell
.\start_autophysicist.bat -BackendMode watch
```

Use `-FrontendMode dev` for frontend development. `npm run dev` starts the development services. Use the normal launcher for research runs.

The backend API is served at:

```text
http://127.0.0.1:8788
```

Technical documentation is available in the [design charter](docs/autophysicist-design-charter.md), [release and clean-clone guide](docs/v4-release-and-clean-clone.md), [capability matrix](docs/v4-release-capability-matrix.md) and [Codex Live guide](docs/codex-live.md). Compatibility configuration examples are in [.env.example](.env.example).

## What Is Included

- React and Vite frontend
- Express and TypeScript backend
- AutoPhysicist research workflow orchestrator
- OpenAI-compatible model adapter and graphical model registry
- Local PDF and text upload handling
- Scientific Python requirements and environment checks
- Stage artifacts, execution records and manuscript exports
- Optional human-in-the-loop Codex Live relay
- Cross-computer migration and release verification tools

## License

AutoPhysicist is licensed under the GNU General Public License, version 3 or later. See [LICENSE.md](LICENSE.md).
