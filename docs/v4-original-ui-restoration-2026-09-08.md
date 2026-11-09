# Original workspace UI restoration

## User-facing contract

The user requires the original English v3 workspace layout and controls before
any new UI optimization. v4 is the independently copied source baseline, not a
replacement dashboard. New design suggestions require discussion first.

The previously authorized differences remain: no upstream rerun/backjump,
immutable accepted Source/evidence, and recoverable project archiving. On 2026-09-09
the user replaced per-run approval with task Start/Continue intent and a common
30-minute single-operation limit with explicit user extensions. Restoring the UI
must not reconnect the retired engine or remove exact code/input binding.
Fixed model capacity is unchanged.

## Confirmed causes and restoration

- The shared stylesheet is unchanged from the v3 baseline. The lost countdown
  was a state-wiring defect: the original timer read browser-owned request state,
  while the new workspace transport saves requests and continues in the backend.
- The original composer has Send, Auto Research Off/On (or Resume), and active
  request Stop/+30m/+1h controls. The separately added Continue/Resume and
  permanent terminal Stop buttons have been removed from the normal workspace.
- The visible Stop now invokes the v4 pause/interruption operation, matching the
  original request-stop behavior. It preserves the task for later continuation.
  The explicit terminal-stop API remains distinct and does not revive terminals.
- Manual API tools and the additional transport-receipt panel are no longer
  displayed in the normal workspace. Raw-request, response, receipt and manual
  submission APIs remain available for development and diagnostic tools. Opening
  a normal project never changes its transport mode or dispatches an API request.
- The original Upload Source action retains contextual supporting-evidence
  registration after Source acceptance; it cannot replace the frozen Source.
  Program Execution remains the original workflow stage, not an additional
  developer panel above the conversation. No extra collapsed settings panel is
  added either; task Start/Continue invokes the accepted program
  without a separate approval card. Exact scope and diagnostic records remain
  available through diagnostic APIs. Viewing the page never starts a task or installs packages.
- The original countdown uses a uniquely matched, in-flight transport receipt,
  its recorded start and effective deadline. It is not inferred from the time a
  page opened or a Continue button was clicked. Missing/ambiguous historical
  timing stays unknown. Refresh, polling and switching projects cannot reset it.
- Explicit +30m/+1h uses a v4 request-specific extension endpoint, not the retired
  v3 request route. The UI changes only after a verified server response. The
  immutable original deadline, fixed stage/task/manual limits and call counts
  remain distinct. Provider-side limits cannot be overridden by this application.
- The bundled human relay accepts an explicit, bounded connection-wait ceiling
  on compatible new requests. The application's shorter deadline still controls
  the connection; only a user extension can move that application deadline.
  Disconnection cancels the relay wait. Legacy/unidentified providers do not
  silently acquire this relay capability.
- Artifact cards again offer Copy Path and Open. Copy Path resolves only a
  published local file bound to the exact accepted artifact, renderer, receipt
  and content hash; it never copies a download URL disguised as a file path.
  If the JSON has not been materialized locally, Open remains available and
  Copy Path is disabled. Reading or copying does not generate a presentation.

## Verification boundary

### Conversation parity

The original conversation presents user messages and readable stage summaries,
not one chat bubble per transport receipt. Workspace reads now include a
project-identity-bound conversation projection from the existing persisted user
messages, including after draft activation. No user history is synthesized when
project records are absent. Older reads cannot replace a newer conversation.

Accepted API summaries and their authored decision/open issues appear through
the original assistant/LaTeX display component without excerpt truncation or new
model calls. Request IDs, fingerprints, raw response JSON and checkpoint audit
rows stay in the underlying records but are excluded from the normal chat and
its visible message count. Rejected or merely received answers are not promoted
to accepted scientific summaries. Full scientific artifacts remain in the
existing stage files; restoring chat is not a scientific rewrite or a new run.

`tools/v4-request-controls-browser.mjs` mounts the real built App with every
network request intercepted. It checks active, idle, manual-only, paused, stale,
completed, unknown, duplicate, missing-time, expired and explicitly extended
receipts, including refresh behavior and original control visibility. Its data
are synthetic; no live research task or model is required. This tool and the
named regression tests must ship with the source export, not only exist in a
developer's temporary output folder.

After a client build, run `npm run test:request-controls-browser`. Windows uses
Edge by default; other platforms use Playwright Chromium. Select explicitly with
`npm run test:request-controls-browser -- --browser=chromium` (or `msedge`).
The chosen browser must already be installed; the check does not install one.

The ordinary `npm run verify` remains the engineering acceptance command.
Engineering tests and offline browser fixtures do not establish provider
compatibility, scientific validity, or journal readiness. The live task must
remain at its saved paused checkpoint throughout UI restoration and restart.
