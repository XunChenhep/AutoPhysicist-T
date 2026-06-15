# AutoPhysicist v2 Skeleton Flow

This project is a workflow-complete skeleton for AutoPhysicist.

It is intentionally not a paper-producing scientific system. Its purpose is to
prove that the full runtime spine can run end to end, write stable artifacts,
route claim status honestly, export a TeX artifact, and produce a final report.

## Runtime Spine

```text
Reference Intake
-> Source Resolution
-> Source Digest
-> Literature Survey
-> Idea Generation
-> Novelty Context Check
-> Research Target Contract
-> Claim-Evidence Contract
-> Data-Need Check
-> Data Contract
-> Derivation Plan
-> Derivation Execution
-> Derivation Review
-> Calculation-Need Check
-> Programming Plan
-> Code Generation
-> Program Execution
-> Computation Review
-> Evidence Ledger
-> Claim Reconciliation
-> Manuscript Draft
-> Export Paper
-> Manuscript Review
-> Repair Router
-> Journal-Fit Review
-> Final Report
```

## What This Skeleton Does

- Writes one artifact directory per stage.
- Uses deterministic local placeholders instead of API scientific judgement.
- Runs one toy derivation contract: `y = 2*x + 1`.
- Generates and executes one toy Python program.
- Exports a skeleton LaTeX file.
- Closes only the workflow-completion claim.
- Keeps all scientific claims open.

## Run

From PowerShell:

```powershell
.\scripts\run_skeleton.ps1
```

Or directly:

```powershell
python .\src\skeleton_flow.py --source "arXiv:2512.01836" --source-type arxiv
```

The runner prints the run directory under `runs/`.

## Important Policy

Skeleton artifacts may validate workflow plumbing only. They must not be cited
as scientific evidence, novelty evidence, manuscript readiness, or journal readiness.
