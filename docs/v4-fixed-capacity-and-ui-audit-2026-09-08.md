# Fixed capacity and original UI functional audit

## Shared capacity policy

This historical interface uses a shared fixed provider-capacity policy.

The fixed policy is now `shared/model-capacity.mjs`: **1,000,000 total context / 384,000 maximum output / 32,000 safety tokens**. The fully reserved input allowance is **584,000 tokens**. These decimal values match DeepSeek's official [integration configuration](https://api-docs.deepseek.com/quick_start/agent_integrations/oh_my_pi/); the [model page](https://api-docs.deepseek.com/quick_start/pricing) calls them 1M context and 384K maximum output. They are not an independent 1M input plus an additional 384K output, and are not measured capabilities of arbitrary providers.

Registry reads, saves, runtime adapters, new manual-session routes, browser creation forms and operator preflight tools share this policy. Stale per-model values no longer override it. Historical attempts and old fixture receipts are not retroactively relabelled. Isolated synthetic protocol tests may still inject smaller diagnostic bounds; they do not dispatch real API calls.

Fixed-policy prepared manual requests also use an 8 MiB raw-response limit and a 64 MiB JSON transport limit (including escaping overhead), avoiding the previous hidden 512 KiB/128 KiB response ceiling. These are finite byte limits, not token measurements or a claim that arbitrary tokenizers share a bytes-per-token ratio. Historical requests retain their original response envelope. Independent source, code-package and execution safety limits are not automatically removed.

For an existing idle session, explicit `POST /api/v4/sessions/:id/capacity-policy` with the exact expected revision and policy ID appends a capacity adoption receipt. It does not change the initial provider declaration, accepted scientific artifacts, old responses, attempt prompts, call counts, time limits, stage or paused status. Passive reads never migrate a task; concurrent, active or terminal tasks cannot be adopted. Subsequent requests use the effective fixed provider and a new input fingerprint. Historical pause messages remain identified as historical in the original UI.

## Original UI: reuse is correct, functional parity is incomplete

The default entry imports the original `App.tsx`, not `V4ResearchApp`. Its stylesheet is byte-identical to v3. Component reuse alone does not establish complete behavior or autonomous workflow readiness.

| Original feature | Current v4 status |
| --- | --- |
| Project list/selection, progress, raw response and artifact display | Connected to real v4 records; passive reads and navigation races tested. |
| New project/source upload | Implemented with actual file upload and manual API model identity; fixed capacity is now automatic. Not the original free-form arXiv flow. |
| Continue/Pause/Resume/Stop/manual JSON response | Connected to v4 controller; this is manual handoff, not automatic provider dispatch. |
| Project title/author edits | Stored as separate metadata. Authors are not inserted into an accepted scientific manuscript. |
| Project deletion | Recoverable archive, with active-request protection; not destructive v3 deletion. |
| Delete accepted source | Disabled because accepted evidence is immutable. |
| Model registry editing/listing/connection checks | Original endpoints retained; local tests cover policy and credential preservation. No real provider connection was tested in this audit. |
| ChairAI selector drives research calls | Not connected; a manual session uses its own bound model identity. |
| Auto Research On | Disabled; automatic v4 provider adapter is not implemented. |
| External Data Acquisition On | Disabled; no automatic retrieval connector. |
| Free-form message / arXiv ID intake | Not connected; explicit rejection instead of invoking the old workflow. |
| Literature/data evidence registration | Implemented as manual evidence admission, not automatic retrieval. |
| Program execution | Separate approval mechanism exists; execution requires a configured interpreter. |
| Workspace path setting | Legacy setting can be saved, but does not relocate v4 journals/outputs or configure v4 execution. |
| Old workflow extension/repair controls | Legacy scientific endpoints are rejected rather than routed around the v4 controller. |

Evidence locations: `src/main.tsx`, `src/App.tsx`, `src/v4OriginalApi.ts`, `src/v4OriginalProjection.ts`, `src/V4ManualResearchPanel.tsx`, `server/src/v4/legacyBoundary.ts`, and the v4 status route. 

The correct next step is to retain original components and interaction patterns and connect each missing feature behind those controls. Copying v3's transport unchanged would call its legacy `/api/bootstrap` (including `ensureSession`) and old workflow routes; it would not operate a v4 session or preserve the forward-only rules. Do not create another replacement UI or claim that importing frontend files completes backend migration.
