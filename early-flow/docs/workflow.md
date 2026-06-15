# Skeleton Workflow Design

The skeleton flow keeps the full AutoPhysicist runtime structure while replacing
scientific work with explicit workflow-only artifacts.

## Paper-Level Meaning

The paper-level diagram can remain compact:

```text
Reference Intake
-> Idea Generation
-> Novelty Assessment
-> Data-Need Assessment
-> Analytic Derivation
-> Computational Execution
-> Manuscript Drafting
-> Evidence Review
-> Journal-Fit Assessment
-> Export
```

## Runtime Expansion

The runtime skeleton expands the compact paper nodes into executable stages:

| Paper node | Runtime stages |
|---|---|
| Reference Intake | Reference Intake, Source Resolution, Source Digest |
| Idea Generation | Literature Survey, Idea Generation |
| Novelty Assessment | Novelty Context Check |
| Data-Need Assessment | Research Target Contract, Claim-Evidence Contract, Data-Need Check, Data Contract |
| Analytic Derivation | Derivation Plan, Derivation Execution, Derivation Review |
| Computational Execution | Calculation-Need Check, Programming Plan, Code Generation, Program Execution, Computation Review |
| Manuscript Drafting | Manuscript Draft, Export Paper |
| Evidence Review | Evidence Ledger, Claim Reconciliation, Manuscript Review |
| Journal-Fit Assessment | Repair Router, Journal-Fit Review |
| Export | Final Report |

## Skeleton Completion Criterion

A skeleton run is complete when:

- all runtime stages write `stage_status.json`;
- the toy derivation contract exists;
- the toy program executes and writes `toy_result.json`;
- the evidence ledger and claim reconciliation exist;
- the manuscript draft and TeX export exist;
- the final report states `workflow_complete_scientific_claims_open`.

This is not a scientific success criterion.
