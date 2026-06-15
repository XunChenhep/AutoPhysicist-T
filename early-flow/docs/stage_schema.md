# Stage Artifact Schema

Every skeleton stage writes:

```json
{
  "schemaVersion": "skeleton-stage-v1",
  "runId": "string",
  "mode": "skeleton",
  "stageId": "string",
  "stageTitle": "string",
  "stageIndex": 0,
  "status": "passed",
  "claimStatus": "open_not_evaluated_in_skeleton",
  "summary": "string",
  "artifacts": ["relative/path"],
  "openIssues": [],
  "nextStage": "string-or-null",
  "createdAt": "ISO-8601"
}
```

## Status Values

- `passed`: the stage wrote its required workflow artifacts.
- `blocked`: the stage could not write a required workflow artifact.
- `workflow_complete_scientific_claims_open`: final run-level state.

## Claim Status Values

- `closed_for_workflow_smoke_test_only`: the stage supports only workflow
  completion.
- `open_not_evaluated_in_skeleton`: no scientific claim was evaluated.

## Run State

The root `state.json` records:

- `runId`
- `currentStage`
- `stageOrder`
- `stageArtifacts`
- `stageStatuses`
- `claims`
- `updatedAt`

Downstream tools should read `state.json` rather than infer run progress from
directory names.
