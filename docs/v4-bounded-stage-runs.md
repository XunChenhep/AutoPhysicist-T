# Bounded stage runs (operator scheduling scope)

The original English UI is unchanged. This backend control supports partial-run validation through the original workspace action endpoint:

`POST /api/v4/workspace/projects/:id/action`

An explicit `turn`, `resume`, or enabled `auto` action may include `stopAfterStageId`, using an exact forward-workflow stage ID, for example `literature_survey`. The existing `expectedRevision` and model selection rules still apply. `null` explicitly clears the boundary. Unknown stages, stale revisions, rewinds and changes to active or sealed checkpoints are rejected.

Draft metadata stores the boundary before activation; the scientific session stores its scheduling boundary independently. Success, an accepted adverse result, and missing-prerequisite degradation all stop new work after the named stage. The next stage can be the pointer but remains unstarted. A stage that could not run is not a usable accepted checkpoint. An API-directed skip retains its skip decision; it does not execute skipped work.

If task exhaustion would otherwise force a local final report outside the requested scope, the session pauses and defers final delivery. Mandatory Final Report remains required when the user resumes the full task. No budget is refunded or renewed.

Reads, restart, recovery, repeated internal Continue and Auto do not release a reached boundary. A fresh explicit original-workspace `resume` (the original Continue control), with a current revision and no replacement boundary, releases a reached boundary. `turn` or Auto alone do not release it. An explicit task cancellation remains distinct from the UI's request Stop/Pause and may publish its local cancellation record.

Frozen cohorts must save this setting with their initial action and audit the returned persisted boundary. Never rely on polling as the only stop fence. Historical tasks without a boundary are not migrated on read. A new repaired cohort starts its consecutive-success count from zero; failed records and previously accepted checkpoints remain immutable.
