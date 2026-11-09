# Fixed capacity and original UI functional audit

## User decision and verified baseline

The user explicitly requested a single DeepSeek V4-style capacity for every API, without smaller startup profiles. The v3 and v4 inherited `modelTokenBudget.ts` files had the same conflicting defaults: registry context 1,048,576, effective runtime context 1,000,000, maximum output 384,000, and per-model overrides. The manual full-flow preflight tool introduced a separate 262,144 / 32,768 / 16,384 profile. That profile, not a provider rejection, caused the current task's local capacity pause.

The fixed policy is now `shared/model-capacity.mjs`: **1,000,000 total context / 384,000 maximum output / 32,000 safety tokens**. The fully reserved input allowance is **584,000 tokens**. These decimal values match DeepSeek's official [integration configuration](https://api-docs.deepseek.com/quick_start/agent_integrations/oh_my_pi/); the [model page](https://api-docs.deepseek.com/quick_start/pricing) calls them 1M context and 384K maximum output. They are not an independent 1M input plus an additional 384K output, and are not measured capabilities of arbitrary providers.

Registry reads, saves, runtime adapters, new manual-session routes, browser creation forms and operator preflight tools share this policy. Stale per-model values no longer override it. Historical attempts and old fixture receipts are not retroactively relabelled. Isolated synthetic protocol tests may still inject smaller diagnostic bounds; they do not dispatch real API calls.

Fixed-policy prepared manual requests also use an 8 MiB raw-response limit and a 64 MiB JSON transport limit (including escaping overhead), avoiding the previous hidden 512 KiB/128 KiB response ceiling. These are finite byte limits, not token measurements or a claim that arbitrary tokenizers share a bytes-per-token ratio. Historical requests retain their original response envelope. Independent source, code-package and execution safety limits are not automatically removed.

For an existing idle session, explicit `POST /api/v4/sessions/:id/capacity-policy` with the exact expected revision and policy ID appends a capacity adoption receipt. It does not change the initial provider declaration, accepted scientific artifacts, old responses, attempt prompts, call counts, time limits, stage or paused status. Passive reads never migrate a task; concurrent, active or terminal tasks cannot be adopted. Subsequent requests use the effective fixed provider and a new input fingerprint. Historical pause messages remain identified as historical in the original UI.

## Original UI: reuse is correct, functional parity is incomplete

The default entry imports the original `App.tsx`, not `V4ResearchApp`. Its stylesheet is byte-identical to v3. The prior browser comparison checked geometry, English copy, read-only state projection and form opening. It did **not** test every original mutation or establish autonomous workflow readiness.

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
| Program execution | Separate approval mechanism exists; current live service reports execution disabled because no interpreter is configured. |
| Workspace path setting | Legacy setting can be saved, but does not relocate v4 journals/outputs or configure v4 execution. |
| Old workflow extension/repair controls | Legacy scientific endpoints are rejected rather than routed around the v4 controller. |

Evidence locations: `src/main.tsx`, `src/App.tsx`, `src/v4OriginalApi.ts`, `src/v4OriginalProjection.ts`, `src/V4ManualResearchPanel.tsx`, `server/src/v4/legacyBoundary.ts`, and the v4 status route. The running service reported `runtimeAdoption=pending`, `realScientificAdapters=false`, automatic provider/retrieval disabled and execution disabled during this audit.

The correct next step is to retain original components and interaction patterns and connect each missing feature behind those controls. Copying v3's transport unchanged would call its legacy `/api/bootstrap` (including `ensureSession`) and old workflow routes; it would not operate a v4 session or preserve the forward-only rules. Do not create another replacement UI or claim that importing frontend files completes backend migration.

## Acceptance record

Implementation verification and the preserved live checkpoint are recorded below after the checks finish. This task changes configuration, not scientific content, and does not authorize workflow advancement, paid model calls or program execution.

- `npm run verify` completed with exit code 0: 2,528 server tests, 2,488 passed, 40 skipped, zero failures; startup, runtime-policy, lint/type, generated-catalogue and production-build checks passed. Final scoped projection/capacity/registry tests also passed (25/25), followed by scoped lint and another successful production build.
- Initial failures were resolved rather than omitted: unused compatibility-argument lint, a test pinned to the superseded charter wording, and a Windows temporary fixture directory lock. The fixture restores cwd immediately after module-root binding and uses bounded cleanup retries; no production credential handling was relaxed.
- On 2026-09-08 at 12:07 UTC, only verified v4 services were restarted with the original launcher. Backend PID 31036 / frontend PID 37540. Startup preserved revision 44 exactly and did not migrate anything implicitly. v3 was not edited or restarted.
- Explicit capacity adoption changed live session `v4-a51860b3-94e6-4f16-943b-490799f6455d` from revision 44 to 45. Comparing the complete snapshots after removing only the new receipt and restoring the revision proved every other field identical. The task remains paused at `data_need_check`, seven requests, no active attempt, eight accepted stages. No deadline extension, scientific edit, code execution or model request occurred.
- Before snapshot SHA-256: `2b9382c265af9fd094004d5f12ffbec25e85ac97fc96a3e08b109d41e9c28cc6`; adopted snapshot: `bd752abd703386feb67bbb10b85dd5f9cb4fc52123424d47ad48230dba8dd27b`. Original declaration and historical failure text remain in the journal.
- Read-only preflight succeeded with the effective fixed policy: complete prompt 222,727 UTF-8 bytes against a 584,000-token input allowance using the recorded byte upper bound. The full authority representation round-tripped exactly; protocol identity was unchanged; no request was reserved. Receipt: `output/qa/v4-fixed-capacity-2026-09-08/live-adoption/context-preflight.json`.
- Post-restart browser verification passed with no browser errors and no mutation requests. Original v3/v4 geometry matched; English fixed-capacity text is visible in New Project; editable capacity fields are absent; the current task separately displays adoption and the historical pause reason. Evidence: `output/qa/v4-fixed-capacity-2026-09-08/browser-accepted/`.
- The original UI functional gaps listed above remain gaps. No automated-provider, live-retrieval, arXiv-chat intake, ChairAI-to-v4 execution selection or workspace relocation was implemented or claimed by this configuration repair.
