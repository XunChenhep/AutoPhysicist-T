# Original English workspace restored on v4

## User-visible entry

- Keep `start_autophysicist.bat` in the v4 project as the launcher.
- v4 remains isolated at `http://127.0.0.1:5174`; v3 remains at port 5173.
- The default entry now loads the original `src/App.tsx` and unchanged `src/index.css`, not the alternate `V4ResearchApp` workspace.
- The browser title is `AutoPhysicist` and document language is `en`. Manual research forms, errors and the diagnostic entry are English.

## Adapter boundary

The original frontend installs a v4-only research transport before hydration. It cannot call the legacy research bootstrap, create legacy sessions, invoke legacy workflow turns or silently extend v4 budgets. Existing non-scientific model-registry and workspace-settings interfaces remain available on this v4 project's backend; no v3 credentials or sessions are copied.

Actual v4 status is projected into the original Stage Navigator. Empty legacy view fields are not scientific results. Raw API responses remain complete, verbatim and expandable. Source file information and artifact/PDF links refer to the existing v4 records. The most recent successful Source PDF is primary; earlier presentations remain accessible.

Project titles and author metadata have their own append-only, hash-bound journal. UI project deletion archives the selected records recoverably instead of deleting research. Running or waiting requests prevent archive; if an archived project is resumed elsewhere, it remains visible. Metadata revisions and scientific revisions are retained independently. Source/evidence records already admitted into research are immutable.

Late polling and late tool responses cannot switch the selected project. Draft responses are bound to the displayed project and attempt. Repeated in-flight actions are blocked; uncertain response transport does not automatically resubmit, and an explicit retry retains its idempotency identity. Page configuration reads do not generate encryption keys or migrate the model registry.

## Deliberate remaining differences from v3

This is restoration of the original UI with the current v4 manual protocol, **not completion of every v3 backend capability**.

- Automatic model dispatch and automatic external retrieval are not connected to the manual v4 protocol. Their controls remain visibly unavailable; no legacy fallback is allowed.
- Free-form chat and automatic arXiv intake are not implemented for this v4 protocol. New projects require actual uploaded source files and explicit provider-capacity declarations.
- Manual API request export, JSON submission, evidence registration and separately authorized execution use v4 tools.
- Model-registry edits do not change a running task's pinned provider or capacity. Author metadata is saved separately and does not modify accepted manuscripts or claim to have entered an API-authored manuscript.
- Project deletion is recoverable archive, and accepted source deletion is unavailable. These differences preserve the research audit trail.

## Research checkpoint preserved

Session: `v4-a51860b3-94e6-4f16-943b-490799f6455d`.

- Revision 44; paused at `data_need_check` before reserving its API request.
- Eight accepted stages through Research Contract; seven manual requests; no active attempt.
- The previously reported context-capacity issue is unchanged. This UI task does not authorize adjusting capacity or continuing research.
- Exact session JSON SHA-256 across the restart/browser checks: `2b9382c265af9fd094004d5f12ffbec25e85ac97fc96a3e08b109d41e9c28cc6`.

## Verification evidence

`tools/v4-original-ui-qa.mjs` compares the live v3 and v4 frontend components using identical read-only empty fixtures, then opens the actual v4 session with every browser write blocked. The original stylesheet is byte-identical. Primary empty-workspace screenshots matched; the original panel geometry was retained. Actual v4 checks cover the 25-stage navigator, eight accepted stages, eight uploaded files, English title/forms, model-editor access and New Project open/close. No browser errors or mutation requests occurred, and the research snapshot remained byte-identical.

Browser evidence: `output/qa/v4-original-english-ui-2026-09-08-final/` (superseded capture attempts are retained separately). The initial browser assertions were corrected to respect the real preflight state (`not_started`, not active), and CSS uppercase display. A GPU capture artifact was resolved in the isolated QA browser, without changing application styles.

The first broad regression run found outdated assertions for the former default entry, Chinese error text and first-session-only restoration. Those assertions were updated to the new explicit entry/English/URL-selection contract; production scientific protocols and artifacts were not changed. Final verification results are recorded below after completion.

### Final verification and restart receipt

- `npm run verify` completed with exit code 0: dependency checks, lint, workflow documentation/prompt checks, runtime-policy checks, frontend/server type checks and both production builds passed.
- The server suite reported 2,504 tests: 2,464 passed, 40 skipped, zero failures. The launcher test group passed its offline startup cases. The separately added original App boundary suite was rerun after the restart: eight passed, zero failures; this count is not added to the broad suite total.
- At 2026-09-08 11:28 UTC, only the verified v4 backend/frontend processes were restarted. The original `start_autophysicist.bat` confirmed readiness at port 5174. Backend PID 9776 and frontend PID 14364 belong to the v4 directory; the existing idle relay was reused. v3 services were not restarted.
- Final post-restart browser receipt: `output/qa/v4-original-english-ui-2026-09-08-restarted/`, observed at `2026-09-08T11:28:23.315Z`. The original v3/v4 fixture geometry matched, all three page variants had zero browser errors, no mutation requests occurred, and the exact research checkpoint hash above remained unchanged.
- Automatic research heartbeat remained disabled during restart. No model call, workflow advancement, budget adjustment, scientific output edit or legacy research bootstrap was performed.
- Final visual review also removed the inherited suggestion to enter an arXiv identifier in chat; the English upload hint now states that automatic arXiv intake is not connected. Scoped lint, both production builds and the browser acceptance run were repeated after this copy-only change. Latest browser evidence: `output/qa/v4-original-english-ui-2026-09-08-accepted/`.
