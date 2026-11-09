# v4 source release and clean-clone acceptance

## Purpose and scope

Move the complete built application together, not a hand-picked replacement UI.
The original English App, backend, shared workflow and capacity policies,
launcher, templates, source-only examples, tests, documentation and CI travel
as one package. See the [capability matrix](v4-release-capability-matrix.md).
Accepted evidence remains frozen and routing remains forward-only: those are
intentional v4 rules, not missing migrated features.

Source transfer does **not** include API credentials, historical projects,
uploaded papers, generated research artifacts, node_modules, Python virtual
environments or machine-specific settings. Configure credentials and execution
paths on the destination. Copying private research checkpoints is a separate,
explicit migration operation, never a public source release.

## Version and environment controls

- Both npm lockfiles install exact dependency resolutions with `npm ci`.
- `shared/model-capacity.mjs` fixes every model at 1,000,000 **total context**,
  384,000 output and 32,000 safety tokens (at most 584,000 input). This does not
  promise that every provider accepts those limits.
- The release fingerprint binds the original frontend, backend, launcher,
  shared policies, production tools and Python environment contract. Stale
  frontend/backend pairings are refused rather than silently used for writes.
- The package manifest additionally hashes every shipped test and document.
  Text is normalized to LF for portable identity. This manifest is a local
  integrity check, not a cryptographic publisher signature.
- `environment-contract.json` declares the narrow full baseline: Windows x64,
  CPython 3.14.5, 28 exact distribution versions, and XeLaTeX prerequisites.
  Wheel hashes and availability of external downloads are not certified.
  Linux core tests do not establish full scientific environment parity.
- The default Python check is read-only. `--install` and the normal Windows
  launcher create a missing project `.venv`; an existing mismatch is preserved
  and refused. Additional API-authored program dependencies remain separate.

## Prepare a complete source package

Run from the project root after intentional edits:

```powershell
npm run release:prepare
npm run check:release
$releaseParent = Join-Path (Split-Path (Get-Location) -Parent) 'autophysicist-release-validation'
New-Item -ItemType Directory -Force $releaseParent
npm run release:clean-clone -- --parent $releaseParent
```

The last command creates a new unique directory containing `source-package`,
`clean-clone` and `clean-clone-receipt.json`. It exports the required source,
checks every manifest hash, makes a local-only Git commit in the export, then
clones it without hard links and verifies it again. It never initializes Git
in the original project, contacts GitHub, overwrites a prior package or stops a
running service. Keep a failed directory for diagnosis; reruns use a new one.

For export without the local Git clone:

```powershell
npm run release:export -- --destination E:/release-parent/new-source-package
node tools/release-source.mjs --verify E:/release-parent/new-source-package
```

The destination must not exist and its parent must already exist. The exporter
rejects links, private runtime paths, unexpectedly large files and private-key
blocks. This is **not a general secret scan**: inspect the staged file list and
run a dedicated secret review before authorizing any public upload. No command
above publishes anything.

Keep the browser-validation clone outside the original source tree. An export
under the original `output` directory is allowed for source inspection, but the
service runner deliberately refuses nested application roots.

## Validate the clean clone, not the warmed-up original

In the returned `clean-clone` directory:

```powershell
npm ci
npm --prefix server ci
python -I -B tools/bootstrap_python_environment.py --install
powershell -NoProfile -File tools/check_pdf_environment.ps1 -RequirePdf
npm run verify
```

`verify` checks release integrity/capability anchors, environment-helper tests,
lint, types, generated workflow documentation and prompts, backend regression
tests, startup policy and both production builds. Its Python execution tests
are trusted synthetic fixtures. It does not call paid providers or run a real
scientific task. Explicit skipped compatibility tests remain reported.

The browser gate uses the repo-pinned Playwright package and an installed
Chromium/Edge browser. It requires an independently isolated clean clone and
an empty workspace, checks server identity, blocks external browser requests,
and refuses to advance research. It exercises the original layout and real
draft/settings/registry controls using only disposable synthetic inputs.
Existing backend tests separately cover transport recovery, bounds, optional
retrieval and the injected full-flow path; a settings click is not evidence of
a paid-provider round trip.

With the normal v4 ports free and the original task safely paused, run from the
clone (substitute the actual original source path):

```powershell
npx playwright install chromium
node tools/run-release-browser.mjs --source-root=E:/projects/autophysicistv4 --output=./output/qa/release-browser --browser=chromium
```

The runner starts and stops only its own backend/frontend child processes. It
does not adopt or kill an existing listener and does not start the model relay.
Use `--browser=msedge` when a local Edge installation is the explicitly chosen
test browser. Repeating the mutating smoke requires a new clean clone; existing
test data and receipts are retained, never wiped to manufacture a fresh pass.

The actual PDF fixture is `tools/v4-restoration-pdf-qa.ts`, run with the installed
server `tsx` loader. It uses the real v4 renderer with explicitly synthetic math,
not a real session. Compilation and page rendering are distinct from the
read-only prerequisite probe. Visually inspect the resulting pages, especially
fractions, integrals, long expressions and literal unsafe commands. Automated
PDF success cannot certify arbitrary future model-authored TeX.

Use `start_autophysicist.bat` for the ordinary Windows launch. The default page
remains `http://127.0.0.1:5174/`. Never kill a service merely because it occupies
a port: verify its project root and ensure the research task is safely paused.

## What a passing release means

A passing local clean-clone run establishes the tested application can be
reconstructed from its source package on this supported host without private
state or copied dependencies. GitHub Actions is configured as a future gate;
only an actual successful remote run proves remote CI acceptance. A release
should record its fingerprint, environment, exact test counts/skips, browser
receipt and PDF inspection result.

It does **not** establish arbitrary provider compatibility, exhaustive live
literature, automatic acquisition of every numerical dataset, reproducibility
of new API-authored calculations, journal-level novelty or publication readiness.
Those require the next explicitly authorized scientific validation round.
