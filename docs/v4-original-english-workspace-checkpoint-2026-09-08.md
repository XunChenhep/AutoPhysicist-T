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
