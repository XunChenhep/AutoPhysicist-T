# AutoPhysicist

**AutoPhysicist** is a local application for agent-assisted research in theoretical physics. It organizes work from reference intake and literature review through research planning, derivation, computation, manuscript preparation and final reporting.

Provide an arXiv identifier, a paper PDF or TeX source, then work stage by stage or enable **Auto Research**. The application records source material, model responses, program executions and stage deliveries so the resulting work can be inspected. Scientific conclusions and manuscripts require review before submission.

The current release supports **API mode only**, through OpenAI-compatible model providers. Local-model integration, including Ollama, is under development and is not currently supported for research runs.

Start with the [Windows quick start](#quick-start-on-windows), then [run a research task](#run-a-research-task).

![AutoPhysicist Research workspace in Night mode with the arXiv input, Auto Research switch and Send button highlighted](docs/images/research-workspace.png)

*The screenshot shows a completed project. To start a new study, use a blank project, enter an arXiv ID, choose whether to enable Auto Research, and click Send.*

## What's new in v0.1.1

- On first launch, the app opens a blank project. Add your own API model in **Models** and select it in **ChairAI**.
- For open-ended studies, the workflow looks for physical questions that remain open even if the source paper is correct. It compares proposed predictions with prior results and asks for a small test that can distinguish competing explanations.
- If prior work covers only part of a proposal, the workflow examines what remains unresolved. An explicit request for verification or reproduction still takes priority.

## Quick Start on Windows

1. Download the source ZIP from [Releases](https://github.com/XunChenhep/AutoPhysicist-T/releases). To test a candidate before release, select its branch on GitHub and choose **Code → Download ZIP**. Extract the entire ZIP into a new folder and open the folder containing `start_autophysicist.exe`.
2. Install [Node.js](https://nodejs.org/) and [CPython 3.14.5 for Windows x64](https://www.python.org/downloads/release/python-3145/). Use **Node.js 24.16.0** for the tested release profile (minimum 20.19). Follow [Python and PDF Tools](#python-and-pdf-tools) to check PATH and prepare LaTeX for PDF output.
3. Double-click **`start_autophysicist.exe`**. The launcher prepares the project Python environment, installs the locked dependencies and builds the application on first startup. An internet connection is needed for those downloads.
4. Open **Models** to configure your provider, then return to **Research** to use the blank project.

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
2. On first launch, open the blank **New Project** already selected in **Research**. Use **New Project** to create another project.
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

## Proof-of-concept case study

A run using the DeepSeek API evaluated the ratio of fourth- to second-order
baryon-number susceptibilities at zero baryon chemical potential in the
fixed-parameter holographic QCD model of
[Chen, Giannuzzi and Nicotri](https://arxiv.org/abs/2512.01836v1).
The run delivered all 25 stages, with three operator-confirmed retries after
technical pauses. The resulting exploratory report documents agreement between
two numerical evaluations at 12 temperature points. The planned statistical
comparison with lattice QCD remains open.

The [Zenodo deposit (DOI: 10.5281/zenodo.24395814)](https://doi.org/10.5281/zenodo.24395814)
is the archive reference for the software snapshot and supporting case-study
materials. The DOI link resolves when the deposit is published.

## Model Setup in the Web UI

A fresh installation starts with an empty model registry. Open **Models** and add an OpenAI-compatible API model using the label, model ID, base URL and API key supplied by your provider. Select the saved model in **ChairAI**. Use the model connection check before starting a research task.

Model settings are stored locally in `data/models.json`, which is ignored by git. Encrypted saved credentials also require the local key at `app-data/model-key.bin` when migrating an installation. Keep those files together and follow the [migration guide](MIGRATION_AND_DEVELOPMENT.md).

The application checks request capacity and reports provider errors in the task. Provider context limits and response behavior still determine which requests the service can accept.

Model requests are text-only. Uploaded images and generated figures can be preserved as local evidence and referenced through their files and extracted text. Inspect figure appearance directly when reviewing a manuscript.

## Python and PDF Tools

### Python setup on Windows

Install **CPython 3.14.5, Windows x64 (64-bit)** using the **Windows installer (64-bit)** on the [Python release page](https://www.python.org/downloads/release/python-3145/). Select **Add python.exe to PATH** in the installer and keep support for `pip` and virtual environments enabled. The project's [environment contract](environment-contract.json) requires this exact Python patch version and architecture.

Open a new PowerShell window after installation and check the interpreter selected by the `python` command, which the launcher uses to create a missing project environment.

```powershell
Get-Command python.exe, node.exe, npm.cmd -All | Select-Object Name, Source
python --version
python -c "import platform, struct, sys; print(sys.executable); print(platform.python_implementation(), platform.machine(), struct.calcsize('P') * 8)"
node --version
npm.cmd --version
```

The Python results should show `Python 3.14.5`, `CPython`, `AMD64` or `x86_64`, and `64`. Check the printed executable path if several Python installations are present. Node.js 24.16.0 is the tested version, and the launcher accepts Node.js 20.19 or newer.

On first startup, the Windows launcher creates the project's `.venv`, downloads the locked scientific Python packages from PyPI, and checks their versions. These include NumPy, SciPy, pandas, Matplotlib and SymPy. Subsequent starts check and reuse that environment. Manual activation of `.venv` is optional because the application uses its interpreter directly. An existing environment with a version or dependency mismatch is preserved and reported for inspection.

In **Settings**, use **Rescan Python** to refresh the available interpreters and inspect the selected environment. Research programs may require additional dependencies beyond the locked baseline, which need separate environment preparation.

Research tasks can execute model-authored Python when calculation is needed. Execution records include the program, interpreter, output and status. Run the application in a local environment appropriate for executing generated research programs.

### LaTeX setup on Windows

Install a TeX distribution separately to generate manuscript and stage PDFs. The tested distribution is **TeX Live 2026**. The [TeX Live Windows installer](https://tug.org/texlive/windows.html) offers a full installation that includes the required engines and packages. The application starts with the locally available tools and leaves installation of the TeX distribution to the user.

PDF generation requires **XeLaTeX**, **BibTeX** for bibliographies, and the packages listed under `pdf.requiredFiles` in [environment-contract.json](environment-contract.json). They include REVTeX (`revtex4-2.cls`), `amsmath`, `amssymb`, `graphicx`, `booktabs`, `natbib` and `fontspec`. The prerequisite checker also uses **kpsewhich** to locate the installed packages.

After installation, open a new PowerShell window and run these checks.

```powershell
Get-Command xelatex.exe, bibtex.exe, kpsewhich.exe -All | Select-Object Name, Source
xelatex --version
bibtex --version
kpsewhich --version
```

In the AutoPhysicist project folder, check the required TeX packages as well.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\check_pdf_environment.ps1 -RequirePdf
```

Run the separate BibTeX command above along with the package check. A successful prerequisite check confirms tool and package availability. Each generated PDF has its own compilation result and log. LaTeX is optional for opening the application, while a missing engine or package causes the affected PDF export to report a failure with its source and log retained.

### Configure PATH when commands are missing

AutoPhysicist finds Python and TeX commands through the Windows `PATH` environment variable. In the Windows Start menu, search for **Edit environment variables for your account**, select **Path** under your user variables, and choose **Edit**. Add the actual directories containing the required executables, keeping the existing entries. For example, a Python installation might use `C:\Python314`, and TeX Live might use `C:\texlive\2026\bin\windows`. Use the paths from your own installation.

If an older Python or TeX installation is selected, use `Get-Command ... -All` to inspect the effective search order and adjust the PATH entry taking precedence. Entries in **System Path** can take precedence over **User Path**, so check both when moving a user entry has no effect. Repeat the version checks after the adjustment. If `python` opens the Microsoft Store, check **Manage app execution aliases** in Windows Settings and the installed Python's PATH entry. The [Python Windows guide](https://docs.python.org/3/using/windows.html) covers command and alias troubleshooting.

Open a new PowerShell window after changing PATH. Restart AutoPhysicist after finishing or safely pausing any active research task so its processes receive the updated environment.

### Check after first startup

Once the launcher has finished creating `.venv`, open PowerShell in the project folder and run the read-only checks.

```powershell
.\.venv\Scripts\python.exe -I -B .\tools\bootstrap_python_environment.py --check
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\check_environment.ps1 -RequirePdf
```

The first command checks the exact project Python baseline. The second checks the local prerequisites, including PDF tools and packages. Running these before the first setup reports the still-missing `.venv`. Once the application is running, `tools/start-autophysicist.ps1 -CheckOnly` checks service readiness and the frontend connection.

The environment checker reports occupied application ports as warnings. When AutoPhysicist is already running, use the service readiness check above to confirm which installation owns those ports.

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

## Known Limitations

- Network interruptions, provider errors and insufficient account balance can require user-confirmed recovery. Follow the task's displayed recovery instructions after checking the provider connection and account status.
- Long equations, numeric lists and table cells can overflow the PDF layout or appear as literal TeX. Inspect the rendered pages and compilation log before sharing a manuscript.
- A Final Report can describe an earlier PDF compilation state. Check the latest manuscript PDF and its current compilation status when reviewing the delivery.
- Scientific claims, numerical conventions and publication suitability require review against the evidence retained with the task.

## Reporting a Problem

Open a report in [GitHub Issues](https://github.com/XunChenhep/AutoPhysicist-T/issues). Include the following details to help reproduce the problem.

- AutoPhysicist version and download source or commit.
- Operating system and, when relevant, Node.js, Python and TeX versions.
- Workflow stage, whether Auto Research was enabled, and the steps immediately before the problem.
- Expected behavior and the exact error message.
- A short relevant log excerpt with API keys, authorization headers and private information removed.

Startup logs are under `.runtime/startup/`. Task-specific records are stored with the task under `output/runs/<taskId>/`. Choose the excerpts relevant to the error and review their contents before attaching them.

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
