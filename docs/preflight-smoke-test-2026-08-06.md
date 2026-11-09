# AutoPhysicist-T Preflight Smoke Test

Date: 2026-08-06

## Scope

This preflight checked the current `E:\示例\autov2` workspace before starting a
new research project. Existing user sessions and scientific artifacts were
preserved. No paid or external model inference was invoked.

## Passed Gates

- Environment check passed for Node.js, npm, Python, scientific Python
  packages, Git, XeLaTeX, pdfLaTeX, latexmk, and workspace write access.
- Frontend and server TypeScript checks passed.
- Workflow documentation synchronization check passed.
- Server tests passed: 170/170.
- Production frontend and backend builds passed.
- Root dependency audit passed with zero known vulnerabilities.
- Server dependency audit passed with zero known vulnerabilities.
- Frontend returned HTTP 200 on port 5173.
- Backend health endpoint returned HTTP 200 on port 8787.
- Codex Live relay reported a healthy human-in-the-loop status on port 9802.
- A temporary TeX source upload completed as an uploaded source artifact.
- Temporary session creation, rename, author persistence, workflow toggle
  persistence, document deletion, and session deletion all completed.
- Temporary author defaults were restored after the smoke run so test metadata
  cannot leak into later manuscripts.
- Every one of the 42 available Artifact Actions in the retained completed
  session returned HTTP 200.
- Browser refresh restored the current project, all 25 merged navigator stages,
  ChairAI choices, and artifact controls without console errors.

## Fixes Applied

### Runtime and API robustness

- Missing or unmaterialized workflow artifacts now return HTTP 404 instead of
  leaking an internal exception as HTTP 500.
- Missing sessions on artifact routes now return an explicit HTTP 404 response.
- Empty upload errors now refer to source-paper files or structured datasets
  instead of the obsolete PDF-or-CSV-only wording.
- Added regression contracts for the 404 behavior and retired manual workflow
  implementations.

### Confirmed dead-code removal

- Removed unused manual Repair Router generation and application methods.
- Removed the retired manual Export Paper application method.
- Removed four zero-inbound legacy modules:
  - `repairRouterEvidence.ts`
  - `texGraphicsManifest.ts`
  - `workflowStructuredArtifactLatex.ts`
  - `latexArtifactRenderer.ts`
- Removed the now-unused artifact policy formatting helper.
- Preserved old-session migration fields and the deprecated Export Paper HTTP
  compatibility response so historical sessions fail predictably.

### Dependency and startup hygiene

- Removed unused root dependencies `diff` and `@types/diff`.
- Updated Vite, the React Vite plugin, Express, Multer, and `tsx`.
- Moved `@types/pdfkit` to development dependencies.
- Declared Node.js `>=20.19.0` in both package manifests.
- Updated the Windows launcher, README, migration guide, and environment checker
  to enforce the same Node.js minimum.
- Added runtime, preview, export, and temporary-workspace paths to `.gitignore`.
- Regenerated the workflow prompt catalog after source cleanup.

## Residual Risks

### Orchestrator size

`server/src/services/orchestrator.ts` is still approximately 57,186 lines. It is
the main maintainability and regression risk. A future refactor should extract
stage-specific services behind the existing public orchestration interface in
small, tested steps. This preflight intentionally did not perform that risky
structural rewrite.

### Lint baseline

The established TypeScript checks, 170 tests, and production build all pass.
An exploratory strict ESLint run still reports 109 errors and 3 warnings, mostly
from a broad React/compiler rule set, intentional control-character regular
expressions, and style rules in legacy code. ESLint is therefore not yet a
reliable project gate. It should be normalized in a separate change rather than
auto-fixed across the large orchestrator.

### Provider boundary

This smoke test deliberately avoided a real external provider call. The first
new project will still be the end-to-end test of the selected provider's
credentials, availability, response length, and scientific output quality.

### Compatibility naming

Some persisted historical fields still contain `MarkdownPath` in their names
even when the current artifact is TeX. They remain for session compatibility
and should only be renamed together with an explicit schema migration.

## Preflight Decision

The current build is ready to start a new workflow test. The known residual
items are maintainability concerns rather than startup or workflow blockers.
