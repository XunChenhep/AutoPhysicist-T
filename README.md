# AutoPhysicist

AutoPhysicist is a local web application for running an agentic physics-research workflow from a source paper to research contracts, derivation/program artifacts, manuscript review, journal-fit review, export, and final report.

## Quick Start

### Windows

Install:

- Node.js 20 or newer: <https://nodejs.org/>
- Python 3.10 or newer: <https://www.python.org/>

Then double-click:

```text
start_autophysicist.bat
```

The script installs frontend/backend npm dependencies if they are missing, starts the local app, and opens:

```text
http://127.0.0.1:5173
```

Keep the server window open while using AutoPhysicist.

For program-execution stages, the generated Python code commonly uses scientific Python packages. Install them once if needed:

```bash
python -m pip install -r requirements.txt
```

### macOS / Linux

Install Node.js 20+ and Python 3.10+, then run:

```bash
chmod +x start_autophysicist.sh
./start_autophysicist.sh
```

Open:

```text
http://127.0.0.1:5173
```

For program-execution stages, install the optional Python dependencies once if needed:

```bash
python3 -m pip install -r requirements.txt
```

## Model Setup

Open the Model Registry in the web UI and add your own OpenAI-compatible model.

Fields:

```text
Display name: any short name shown in the UI
Model ID: provider model name, for example gpt-5.5, glm-5.1, deepseek-v4-pro, moonshot-v1-32k
Base URL: provider OpenAI-compatible API base URL
API key: your own API key
```

No API keys are included in this repository. Local model settings are saved under `data/models.json`, which is ignored by git.

## Input

AutoPhysicist is currently designed for source-paper-driven workflows. Provide one of:

- an arXiv identifier
- a TeX source file
- a reference-paper PDF

CSV/TSV data files are usually supplied later only when the workflow asks for specific data or validation inputs.

## Workflow

The active workflow is:

```text
Reference Intake
-> Source Resolution / Source Digest
-> Source Formula Ledger
-> Literature Survey
-> Idea Generation
-> Novelty Context Check
-> Research Target Contract
-> Claim-Evidence Contract
-> Data-Need Check
-> Data Contract
-> Data Auto Acquisition
-> Data Intake Validation
-> Derivation Plan
-> Equation Lock
-> Algebra Draft
-> Algebra Review
-> Derivation Execution
-> Derivation Review
-> Calculation-Need Check
-> Programming Plan
-> Program Planning Handoff
-> Program Data Preparation
-> Code Generation
-> Program Execution
-> Computation Review
-> Evidence Ledger
-> Claim Reconciliation
-> Manuscript Draft
-> Manuscript Review
-> Repair Router
-> Journal-Fit Review
-> Export Paper
-> Final Report
```

With Auto Research off, the workflow pauses after stages and asks you to continue. With Auto Research on, it attempts to advance automatically.

## Project Rules

- Scientific content must be authored or judged by the configured API model.
- Local code may save, render, compile, manage paths, run programs, and record status.
- Local code must not fabricate source-specific scientific claims, equations, data, manuscript prose, or review decisions.
- Human-readable artifacts are LaTeX/TeX-first; JSON is used for machine-readable state.
- Executable research programs are Python files.
- Generated figures should be PDF files.

## Generated Local Files

These folders are created during use and are intentionally ignored by git:

```text
node_modules/
server/node_modules/
dist/
server/dist/
app-data/
autophysicist-output/
data/models.json
logs/
```

Do not upload local sessions, uploaded papers, generated outputs, or API-key configuration to GitHub.

## Notes and warnings

Do not open `index.html` directly. AutoPhysicist needs its backend server for file upload, PDF parsing, artifact writing, and model calls.

The software contained in this repository is currently under development and it is not production-ready. It is engineered to be used on local machines only, and it __should be never executed on a publicly reachable server__, since this would expose high/critical vulnerabilities due to lack of authentication/authorization layers. 

## License

This project is licensed under the GNU General Public License v3.0 (GPLv3).

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the `LICENSE.md` file for more details.
