# AutoPhysicist v4 Migration and Development

## Current v4 boundary

For the current reproducible source-only release procedure, start with the [clean-clone guide](docs/v4-release-and-clean-clone.md). Use its export command instead of manually selecting frontend/backend files. The [capability matrix](docs/v4-release-capability-matrix.md) distinguishes restored functions from deliberate forward-only differences and remaining limitations.

This directory is an independent source-only development copy from v3, not a migrated research session. The [v4 charter](docs/autophysicist-design-charter.md) is the construction target; runtime adoption is pending. Do not copy paused v3 sessions into this directory or infer that old repair state is compatible with the future forward-only controller. The exact paused-run instructions below apply only to the same compatible engine/schema on another machine, not to v3-to-v4 migration.

The [preparation checklist](docs/v4-preparation-and-acceptance.md) records what is ready and what still blocks formal v4 research. No API credentials, scientific Python environment or live session were imported.

This guide covers two different operations:

1. moving the AutoPhysicist source code to another computer; and
2. moving an exact paused workflow together with its private research state.

The current one-click launcher targets Windows. The TypeScript source is
portable, but macOS and Linux users must start the frontend, backend, and any
live relay from a terminal because `start_autophysicist.bat` is Windows-only.

## 1. Prerequisites

Install the following tools on the destination computer:

- Node.js including npm (minimum 20.19; release validation profile 24.16.0);
- CPython 3.14.5 Windows x64 for the fully locked scientific baseline;
- a LaTeX distribution with `xelatex` and the v4 packages in `environment-contract.json`;
- `latexmk` is strongly recommended for manuscripts with references;
- Git is recommended for development but is not required to run the app.

The LaTeX tools are technically optional for early workflow stages, but they
are required for reliable PDF artifacts and manuscript export.

Run the environment checker from the project root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\check_environment.ps1
```

The checker does not print API keys and does not install or modify packages.

## 2. Choose a Transfer Type

### Source-only transfer

Use this option to continue development or start new projects. Copy the source
tree, but omit machine-specific and regenerated directories:

```text
node_modules/
server/node_modules/
dist/
server/dist/
app-data/
research-workspace/
autophysicist-output/
tmp/
$preview/
logs/
.runtime/
.venv/
data/models.json
data/models.json.bak
```

Do not rely on copied `node_modules` directories. Native and optional Node
packages may differ across operating systems, CPU architectures, and Node
versions. Reinstall them on the destination computer.

### Exact paused-run transfer

Use this option only when the destination computer must continue the same
workflow session. First stop AutoPhysicist so session files are not changing,
then copy:

```text
the complete source tree
app-data/
autophysicist-output/
the uploaded source files used by the run
```

`app-data/` can contain unpublished source material, full API prompts, relay
requests, and workflow checkpoints. `autophysicist-output/` contains generated
research artifacts. Treat both directories as private research data.

`data/models.json` and `data/models.json.bak` can contain model credentials or
encrypted local credential material. Do not share them. Re-enter model
settings in the web interface on the destination computer.

Codex Live state deserves special care. The relay files can be transferred,
but a Codex desktop conversation is not embedded in the repository. Start a
new Codex task on the destination computer and ask it to take over the pending
requests under `app-data/live-api/codex/`.

## 3. Install Project Dependencies

Open PowerShell in the copied project root:

```powershell
git config --local core.longpaths true
npm ci
npm --prefix server ci
python -I -B tools/bootstrap_python_environment.py --install
```

The two npm commands install exactly the versions recorded in the committed
lockfiles. Use `npm install` only when intentionally changing dependencies and
updating those lockfiles. The Git setting is checkout-local and prevents deeply
nested ignored research artifacts from breaking Windows status scans.

Select the supported base interpreter before creating a new `.venv`. The
bootstrap installs the complete 28-distribution lock only into a newly created
project environment. Existing environments are checked, never replaced or
silently repaired. A read-only verification is:

```powershell
python -I -B tools/bootstrap_python_environment.py --check --json
```

The baseline requirements support common numerical, symbolic, tabular,
plotting, image, and PDF-inspection tasks. An API-authored Programming Plan may
legitimately require another scientific package. Install such a dependency
explicitly into a separately configured program environment and record it with
the project rather than weakening the planned calculation. The Windows lock
does not certify Linux/macOS scientific dependency parity or downloaded wheel
hashes. The TypeScript/standard-library test profile is a separate scope.

## 4. Configure Models

The current release supports API mode only through OpenAI-compatible model
providers. Local-model integration, including Ollama, is under development and
is not currently supported for research runs. Retained local-model interfaces
and development tests do not establish released support.

Start AutoPhysicist and add an OpenAI-compatible API model in Model Registry.
Enter the model ID, base URL, and API key supplied by the provider.

Never commit or publish:

```text
data/models.json
data/models.json.bak
app-data/
```

For development, Codex Live is a human-in-the-loop local relay, not an unattended external API.
See `docs/codex-live.md` for its request and response protocol.

## 5. Start and Verify

On Windows, double-click:

```text
start_autophysicist.bat
```

Or start it from PowerShell:

```powershell
npm run dev
```

Expected local endpoints:

```text
Frontend:   http://127.0.0.1:5174
Backend:    http://127.0.0.1:8788
Codex Live: http://127.0.0.1:9803
```

These defaults come from `shared/local-runtime.json`. The normal launcher checks or starts all three local services; direct development commands start only their requested components. A port owned by another project must not be reused or stopped. Development UI availability is not v4 scientific workflow acceptance.

Run the following checks before changing workflow logic:

```powershell
npm run verify
```

This offline gate runs linting, generated-workflow/document consistency checks,
frontend and backend type checks, the backend test suite, and production builds.
It does not contact a model provider, run a generated research program, deploy,
or require Python/LaTeX. On Windows, the environment and project gate can be run
together with:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\check_environment.ps1 -RunProjectChecks
```

## 6. Continue Development Safely

Before editing, inspect the repository state:

```powershell
git status --short
git branch --show-current
```

Uncommitted and untracked source files are preserved by a complete folder copy
but are not preserved by cloning a remote repository. Create a deliberate
commit or a verified archive before moving computers.

Keep these project invariants:

- API models author scientific content and scientific judgments.
- Local code stores, renders, executes, validates mechanically, and routes.
- Workflow fixes must be generic rather than tailored to one paper or field.
- Human-readable scientific artifacts are standalone LaTeX/PDF.
- Machine artifacts preserve structured JSON and complete provenance.
- Critical evidence is not silently truncated or reduced to a first-N subset.

## 7. Troubleshooting

### The launcher says Node.js or Python is missing

Install the required runtime and open a new terminal so `PATH` is refreshed.
Then rerun the environment checker.

### The web page opens but PDF files are missing

Confirm that at least one of `xelatex` or `pdflatex` is on `PATH`. Install
`latexmk` for multi-pass manuscripts and bibliography resolution.

### A generated Python program reports an import error

Install the dependency declared by the API-authored Programming Plan. The
baseline `requirements.txt` is intentionally not an allowlist.

### The copied paused session does not resume

Verify that `app-data/`, `autophysicist-output/`, and the uploaded source files
were copied after AutoPhysicist stopped. For Codex Live, start a new Codex task
and explicitly hand it the pending local relay request.
