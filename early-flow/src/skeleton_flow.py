from __future__ import annotations

import argparse
import csv
import hashlib
import json
import shutil
import subprocess
import sys
import textwrap
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


PROJECT_ROOT = Path(__file__).resolve().parents[1]


STAGES = [
    ("reference_intake", "Reference Intake"),
    ("source_resolution", "Source Resolution"),
    ("source_digest", "Source Digest"),
    ("literature_survey", "Literature Survey"),
    ("idea_generation", "Idea Generation"),
    ("novelty_context_check", "Novelty Context Check"),
    ("research_target_contract", "Research Target Contract"),
    ("claim_evidence_contract", "Claim-Evidence Contract"),
    ("data_need_check", "Data-Need Check"),
    ("data_contract", "Data Contract"),
    ("derivation_plan", "Derivation Plan"),
    ("derivation_execution", "Derivation Execution"),
    ("derivation_review", "Derivation Review"),
    ("calculation_need_check", "Calculation-Need Check"),
    ("programming_plan", "Programming Plan"),
    ("code_generation", "Code Generation"),
    ("program_execution", "Program Execution"),
    ("computation_review", "Computation Review"),
    ("evidence_ledger", "Evidence Ledger"),
    ("claim_reconciliation", "Claim Reconciliation"),
    ("manuscript_draft", "Manuscript Draft"),
    ("export_paper", "Export Paper"),
    ("prd_style_review", "Manuscript Review"),
    ("repair_router", "Repair Router"),
    ("journal_fit_review", "Journal-Fit Review"),
    ("final_report", "Final Report"),
]


SCIENTIFIC_CLAIM_STATUS = "open_not_evaluated_in_skeleton"
WORKFLOW_CLAIM_STATUS = "closed_for_workflow_smoke_test_only"


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def stable_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def slugify(text: str) -> str:
    cleaned = []
    for char in text.lower():
        if char.isalnum():
            cleaned.append(char)
        elif cleaned and cleaned[-1] != "-":
            cleaned.append("-")
    return "".join(cleaned).strip("-")[:60] or "source"


def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text.rstrip() + "\n", encoding="utf-8")


def write_csv(path: Path, rows: list[dict[str, Any]], fieldnames: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow(row)


def latex_escape(text: str) -> str:
    replacements = {
        "\\": r"\textbackslash{}",
        "&": r"\&",
        "%": r"\%",
        "$": r"\$",
        "#": r"\#",
        "_": r"\_",
        "{": r"\{",
        "}": r"\}",
        "~": r"\textasciitilde{}",
        "^": r"\textasciicircum{}",
    }
    return "".join(replacements.get(char, char) for char in text)


class SkeletonRun:
    def __init__(self, source: str, source_type: str, run_id: str | None = None) -> None:
        self.source = source
        self.source_type = source_type
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        source_slug = slugify(source)
        self.run_id = run_id or f"skeleton_{timestamp}_{source_slug}"
        self.run_dir = PROJECT_ROOT / "runs" / self.run_id
        self.context: dict[str, Any] = {
            "runId": self.run_id,
            "mode": "skeleton",
            "source": source,
            "sourceType": source_type,
            "createdAt": utc_now(),
            "stageArtifacts": {},
            "stageStatuses": {},
            "claims": [],
        }

    def rel(self, path: Path) -> str:
        return str(path.relative_to(self.run_dir)).replace("\\", "/")

    def stage_dir(self, stage_id: str) -> Path:
        return self.run_dir / "stages" / stage_id

    def write_stage_status(
        self,
        stage_id: str,
        stage_title: str,
        index: int,
        artifacts: list[Path],
        open_issues: list[str] | None = None,
        status: str = "passed",
        claim_status: str = SCIENTIFIC_CLAIM_STATUS,
        summary: str = "",
    ) -> None:
        next_stage = STAGES[index + 1][0] if index + 1 < len(STAGES) else None
        payload = {
            "schemaVersion": "skeleton-stage-v1",
            "runId": self.run_id,
            "mode": "skeleton",
            "stageId": stage_id,
            "stageTitle": stage_title,
            "stageIndex": index,
            "status": status,
            "claimStatus": claim_status,
            "summary": summary,
            "artifacts": [self.rel(path) for path in artifacts],
            "openIssues": open_issues or [],
            "nextStage": next_stage,
            "createdAt": utc_now(),
        }
        status_path = self.stage_dir(stage_id) / "stage_status.json"
        write_json(status_path, payload)
        self.context["stageArtifacts"][stage_id] = payload["artifacts"] + [self.rel(status_path)]
        self.context["stageStatuses"][stage_id] = status

    def run(self) -> Path:
        self.run_dir.mkdir(parents=True, exist_ok=True)
        for index, (stage_id, stage_title) in enumerate(STAGES):
            handler = getattr(self, f"stage_{stage_id}")
            handler(index, stage_title)
            self.write_state(current_stage=stage_id)
        self.write_state(current_stage="complete")
        return self.run_dir

    def write_state(self, current_stage: str) -> None:
        payload = {
            **self.context,
            "currentStage": current_stage,
            "updatedAt": utc_now(),
            "stageOrder": [{"stageId": sid, "stageTitle": title} for sid, title in STAGES],
        }
        write_json(self.run_dir / "state.json", payload)

    def stage_reference_intake(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("reference_intake")
        source_hash = stable_hash(self.source)
        payload = {
            "inputType": self.source_type,
            "source": self.source,
            "sourceHash": source_hash,
            "accepted": True,
            "skeletonPolicy": "Record the input only; do not evaluate scientific content.",
        }
        path = stage_dir / "reference_intake.json"
        write_json(path, payload)
        self.context["sourceHash"] = source_hash
        self.write_stage_status("reference_intake", title, index, [path], summary="Input recorded.")

    def stage_source_resolution(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("source_resolution")
        source_text = (
            f"Skeleton source for {self.source}.\n\n"
            "This is a deterministic placeholder used to validate workflow routing. "
            "It is not a scientific source digest."
        )
        resolution = {
            "resolved": True,
            "resolutionMode": "skeleton_stub",
            "sourceType": self.source_type,
            "sourceTextPath": "source_text.txt",
            "openIssues": ["Real PDF/TeX/arXiv source parsing is not performed in skeleton mode."],
        }
        json_path = stage_dir / "source_resolution.json"
        text_path = stage_dir / "source_text.txt"
        write_json(json_path, resolution)
        write_text(text_path, source_text)
        self.context["sourceText"] = source_text
        self.write_stage_status(
            "source_resolution",
            title,
            index,
            [json_path, text_path],
            open_issues=resolution["openIssues"],
            summary="Source resolution stub created.",
        )

    def stage_source_digest(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("source_digest")
        digest = {
            "topic": "workflow smoke test",
            "keywords": ["agentic workflow", "claim evidence", "skeleton run"],
            "possibleEquations": ["toy_relation: y = 2*x + 1"],
            "possibleDataNeeds": ["toy_input.csv for runtime validation"],
            "limitations": ["No real source understanding is claimed."],
        }
        json_path = stage_dir / "source_digest.json"
        md_path = stage_dir / "source_digest.tex"
        write_json(json_path, digest)
        write_text(
            md_path,
            """# Source Digest

- Topic: workflow smoke test
- Toy equation: `y = 2*x + 1`
- Data need: optional `toy_input.csv`
- Limitation: no real scientific source understanding is claimed.
""",
        )
        self.context["sourceDigest"] = digest
        self.write_stage_status("source_digest", title, index, [json_path, md_path], summary="Digest stub written.")

    def stage_literature_survey(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("literature_survey")
        references = [
            {
                "title": "Skeleton source reference placeholder",
                "role": "source anchor",
                "status": "placeholder_only",
            },
            {
                "title": "Related literature placeholder",
                "role": "context anchor",
                "status": "requires_real_survey",
            },
        ]
        json_path = stage_dir / "literature_survey.json"
        md_path = stage_dir / "literature_survey.tex"
        write_json(json_path, {"references": references, "claimStatus": SCIENTIFIC_CLAIM_STATUS})
        write_text(
            md_path,
            """# Literature Survey

- Source anchor: placeholder only.
- Related literature: placeholder only.
- Claim status: real novelty and coverage are not evaluated in skeleton mode.
""",
        )
        self.context["literatureSurvey"] = references
        self.write_stage_status(
            "literature_survey",
            title,
            index,
            [json_path, md_path],
            open_issues=["Real literature coverage is not checked in skeleton mode."],
            summary="Literature survey placeholder written.",
        )

    def stage_idea_generation(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("idea_generation")
        ideas = [
            {
                "ideaId": "I1",
                "title": "Skeleton claim routing smoke test",
                "motivation": "Validate that an idea can be carried through all workflow stages.",
                "mainClaim": "The workflow can produce a complete trace with open scientific claims.",
                "risks": ["No scientific result is produced."],
                "neededEvidence": ["stage artifacts", "toy derivation", "toy runtime output"],
            }
        ]
        json_path = stage_dir / "idea_cards.json"
        md_path = stage_dir / "idea_cards.tex"
        write_json(json_path, {"ideas": ideas, "selectionPolicy": "single deterministic skeleton idea"})
        write_text(
            md_path,
            """# Idea Cards

## I1. Skeleton claim routing smoke test

Validate that a source can pass through the full AutoPhysicist runtime spine while keeping scientific claims open.
""",
        )
        self.context["selectedIdea"] = ideas[0]
        self.write_stage_status("idea_generation", title, index, [json_path, md_path], summary="One skeleton idea generated.")

    def stage_novelty_context_check(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("novelty_context_check")
        payload = {
            "noveltyStatus": "unchecked_in_skeleton",
            "checkedSources": [],
            "intendedFutureSources": ["arXiv", "INSPIRE-HEP", "source references"],
            "decision": "continue_as_workflow_test",
        }
        path = stage_dir / "novelty_context_check.json"
        write_json(path, payload)
        self.write_stage_status(
            "novelty_context_check",
            title,
            index,
            [path],
            open_issues=["Literature novelty is not checked in skeleton mode."],
            summary="Novelty explicitly left unchecked.",
        )

    def stage_research_target_contract(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("research_target_contract")
        target = {
            "targetId": "RTC1",
            "targetTitle": "Workflow-complete skeleton trace with open scientific claims",
            "targetStatus": "workflow_test_target",
            "allowedClaims": ["workflow trace completeness"],
            "excludedClaims": ["new physics result", "publication-grade manuscript", "validated novelty"],
            "downgradePolicy": "Always downgrade scientific claims to open/not evaluated.",
        }
        path = stage_dir / "research_target_contract.json"
        write_json(path, target)
        self.context["researchTarget"] = target
        self.write_stage_status("research_target_contract", title, index, [path], summary="Target contract locked.")

    def stage_claim_evidence_contract(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("claim_evidence_contract")
        claims = [
            {
                "claimId": "C1",
                "claim": "The skeleton runner completes the full runtime stage spine.",
                "claimType": "workflow",
                "neededDerivation": "toy derivation artifact exists",
                "neededComputation": "toy program output exists",
                "neededData": "toy CSV template exists",
                "closureCriterion": "all stages write status artifacts",
                "status": "open_until_final_report",
            },
            {
                "claimId": "C2",
                "claim": "The source implies a publishable physics result.",
                "claimType": "scientific",
                "neededDerivation": "real derivation",
                "neededComputation": "real computation if required",
                "neededData": "real data/provenance if required",
                "closureCriterion": "not evaluated in skeleton mode",
                "status": SCIENTIFIC_CLAIM_STATUS,
            },
        ]
        path = stage_dir / "claim_evidence_contract.json"
        write_json(path, {"claims": claims, "skeletonPolicy": "Only workflow claims may close."})
        self.context["claims"] = claims
        self.write_stage_status("claim_evidence_contract", title, index, [path], summary="Claims split from evidence needs.")

    def stage_data_need_check(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("data_need_check")
        payload = {
            "dataNeeded": True,
            "reason": "Skeleton runtime uses a toy CSV to validate data-contract and program-execution plumbing.",
            "scientificDataNeeded": "not_evaluated",
            "nextAction": "write_toy_csv_templates",
        }
        path = stage_dir / "data_need_check.json"
        write_json(path, payload)
        self.write_stage_status("data_need_check", title, index, [path], summary="Toy data need declared.")

    def stage_data_contract(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("data_contract")
        template_path = stage_dir / "templates" / "toy_input.csv"
        provenance_path = stage_dir / "templates" / "data_provenance.csv"
        contract_path = stage_dir / "data_contract.json"
        write_csv(
            template_path,
            [{"x": 1.0, "note": "toy row for skeleton runtime only"}],
            ["x", "note"],
        )
        write_csv(
            provenance_path,
            [{"artifact": "toy_input.csv", "source": "skeleton generated", "claimUse": "workflow runtime only"}],
            ["artifact", "source", "claimUse"],
        )
        contract = {
            "dataContractStatus": "materialized_toy_data",
            "templates": [self.rel(template_path), self.rel(provenance_path)],
            "skeletonPolicy": "Toy data may validate runtime only; it cannot close scientific claims.",
        }
        write_json(contract_path, contract)
        self.context["toyDataPath"] = self.rel(template_path)
        self.write_stage_status("data_contract", title, index, [contract_path, template_path, provenance_path], summary="Toy CSV templates materialized.")

    def stage_derivation_plan(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("derivation_plan")
        plan = {
            "planStatus": "ready_for_skeleton_derivation_execution",
            "derivationGoals": [
                {
                    "goalId": "G1_toy_relation",
                    "objective": "Derive y = 2*x + 1 as a toy executable relation.",
                    "supportsClaim": "C1",
                    "scientificUse": "none",
                }
            ],
        }
        path = stage_dir / "derivation_plan.json"
        write_json(path, plan)
        self.write_stage_status("derivation_plan", title, index, [path], summary="Toy derivation goal planned.")

    def stage_derivation_execution(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("derivation_execution")
        derivation = {
            "executionStatus": "completed_for_skeleton",
            "goalId": "G1_toy_relation",
            "derivation": "Given x, define y = 2*x + 1. This is a workflow-test relation, not a physics derivation.",
            "assumptions": ["x is numeric", "relation has no scientific meaning"],
            "claimStatus": WORKFLOW_CLAIM_STATUS,
        }
        contracts = {
            "status": "ready_for_toy_programming",
            "contracts": [
                {
                    "contractId": "toy-linear-evaluator",
                    "goalId": "G1_toy_relation",
                    "status": "ready",
                    "formula": "y = 2*x + 1",
                    "inputArtifacts": ["toy_input.csv"],
                    "outputConvention": "toy_result.json and toy_result.csv",
                    "validityDomain": "workflow smoke test only",
                }
            ],
        }
        json_path = stage_dir / "derivation_execution.json"
        contract_path = stage_dir / "derivation_contracts" / "derivation_contracts_index.json"
        write_json(json_path, derivation)
        write_json(contract_path, contracts)
        self.write_stage_status("derivation_execution", title, index, [json_path, contract_path], claim_status=WORKFLOW_CLAIM_STATUS, summary="Toy derivation contract written.")

    def stage_derivation_review(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("derivation_review")
        review = {
            "reviewVerdict": "sufficient_for_workflow_test",
            "supportsWorkflowClaim": True,
            "supportsScientificClaim": False,
            "route": "calculation_need_check",
        }
        path = stage_dir / "derivation_review.json"
        write_json(path, review)
        self.write_stage_status("derivation_review", title, index, [path], summary="Derivation accepted only for skeleton workflow.")

    def stage_calculation_need_check(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("calculation_need_check")
        payload = {
            "programmingNeeded": True,
            "reason": "Run a toy calculation to verify code generation and execution stages.",
            "scientificComputationNeeded": "not_evaluated",
        }
        path = stage_dir / "calculation_need_check.json"
        write_json(path, payload)
        self.write_stage_status("calculation_need_check", title, index, [path], summary="Toy programming path selected.")

    def stage_programming_plan(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("programming_plan")
        plan = {
            "planVerdict": "ready_for_code_generation",
            "programmingTasks": [
                {
                    "taskId": "T1_toy_linear_evaluator",
                    "purpose": "Read toy_input.csv, compute y=2*x+1, write JSON/CSV outputs.",
                    "supportsClaim": "C1",
                    "evidenceTier": "workflow_only",
                }
            ],
        }
        path = stage_dir / "programming_plan.json"
        write_json(path, plan)
        self.write_stage_status("programming_plan", title, index, [path], summary="One toy programming task planned.")

    def stage_code_generation(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("code_generation")
        code_path = stage_dir / "generated" / "T1_toy_linear_evaluator" / "run_task.py"
        manifest_path = stage_dir / "code_generation_manifest.json"
        code = r'''
import argparse
import csv
import json
from pathlib import Path


def run(data_dir: str, out_dir: str) -> None:
    data_path = Path(data_dir) / "toy_input.csv"
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    if not data_path.exists():
        (out / "blocked_status.json").write_text(json.dumps({
            "status": "blocked",
            "reason": "toy_input.csv missing",
            "requiredRepairStage": "data_contract"
        }, indent=2), encoding="utf-8")
        return

    rows = []
    with data_path.open("r", newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            x = float(row["x"])
            rows.append({"x": x, "y": 2 * x + 1, "note": "workflow-only toy calculation"})

    with (out / "toy_result.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["x", "y", "note"])
        writer.writeheader()
        writer.writerows(rows)

    payload = {
        "status": "completed",
        "scientificClaimClosed": False,
        "workflowOnly": True,
        "formula": "y = 2*x + 1",
        "rows": rows,
    }
    (out / "toy_result.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")
    (out / "completed_status.json").write_text(json.dumps({
        "status": "completed",
        "outputs": ["toy_result.json", "toy_result.csv"]
    }, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", required=True)
    parser.add_argument("--out-dir", required=True)
    args = parser.parse_args()
    run(args.data_dir, args.out_dir)
'''
        write_text(code_path, code)
        manifest = {
            "codeGenerationStatus": "completed_deterministic_skeleton",
            "generatedFiles": [self.rel(code_path)],
            "scientificClaimClosed": False,
        }
        write_json(manifest_path, manifest)
        self.context["generatedCodePath"] = self.rel(code_path)
        self.write_stage_status("code_generation", title, index, [manifest_path, code_path], summary="Toy code generated.")

    def stage_program_execution(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("program_execution")
        workspace = stage_dir / "workspace"
        task_dir = stage_dir / "tasks" / "T1_toy_linear_evaluator"
        workspace.mkdir(parents=True, exist_ok=True)
        task_dir.mkdir(parents=True, exist_ok=True)
        src_data = self.run_dir / self.context["toyDataPath"]
        shutil.copy2(src_data, workspace / "toy_input.csv")
        code_path = self.run_dir / self.context["generatedCodePath"]
        command = [sys.executable, str(code_path), "--data-dir", str(workspace), "--out-dir", str(task_dir)]
        result = subprocess.run(command, cwd=str(code_path.parent), text=True, capture_output=True)
        write_text(task_dir / "stdout.txt", result.stdout or "")
        write_text(task_dir / "stderr.txt", result.stderr or "")
        if result.returncode == 0 and (task_dir / "completed_status.json").exists():
            shutil.copy2(task_dir / "toy_result.json", workspace / "toy_result.json")
            shutil.copy2(task_dir / "toy_result.csv", workspace / "toy_result.csv")
            status = "passed"
            summary = "Toy program executed."
            issues: list[str] = []
        else:
            status = "blocked"
            summary = "Toy program failed."
            issues = ["Program execution failed; inspect stdout/stderr."]
        report = {
            "programExecutionStatus": status,
            "command": command,
            "exitCode": result.returncode,
            "outputs": [self.rel(path) for path in task_dir.glob("*")],
            "scientificClaimClosed": False,
        }
        report_path = stage_dir / "program_execution.json"
        write_json(report_path, report)
        self.context["programExecutionStatus"] = status
        self.context["toyResultPath"] = self.rel(task_dir / "toy_result.json") if (task_dir / "toy_result.json").exists() else None
        artifacts = [report_path] + list(task_dir.glob("*"))
        self.write_stage_status("program_execution", title, index, artifacts, open_issues=issues, status=status, summary=summary)

    def stage_computation_review(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("computation_review")
        runtime_valid = self.context.get("programExecutionStatus") == "passed"
        review = {
            "reviewVerdict": "runtime_valid_science_open" if runtime_valid else "runtime_invalid",
            "runtimeValid": runtime_valid,
            "supportsWorkflowClaim": runtime_valid,
            "supportsScientificClaim": False,
            "route": "evidence_ledger" if runtime_valid else "programming_plan",
        }
        path = stage_dir / "computation_review.json"
        write_json(path, review)
        self.write_stage_status("computation_review", title, index, [path], summary="Computation reviewed for runtime only.")

    def stage_evidence_ledger(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("evidence_ledger")
        ledger = {
            "ledgerStatus": "complete_for_skeleton",
            "workflowEvidence": {
                "sourceDigest": "present",
                "claimEvidenceContract": "present",
                "derivationContract": "present",
                "programOutput": "present" if self.context.get("toyResultPath") else "missing",
            },
            "scientificEvidence": "not_evaluated",
            "openGaps": ["No real novelty check", "No real derivation", "No real computation", "No publishable claim"],
        }
        json_path = stage_dir / "evidence_ledger.json"
        md_path = stage_dir / "evidence_ledger.tex"
        write_json(json_path, ledger)
        write_text(
            md_path,
            """# Evidence Ledger

Workflow evidence is present for the skeleton run. Scientific evidence is intentionally not evaluated.
""",
        )
        self.context["evidenceLedger"] = ledger
        self.write_stage_status("evidence_ledger", title, index, [json_path, md_path], summary="Evidence ledger assembled.")

    def stage_claim_reconciliation(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("claim_reconciliation")
        reconciliation = {
            "claims": [
                {
                    "claimId": "C1",
                    "status": WORKFLOW_CLAIM_STATUS,
                    "reason": "All required workflow artifacts were generated.",
                },
                {
                    "claimId": "C2",
                    "status": SCIENTIFIC_CLAIM_STATUS,
                    "reason": "Skeleton mode does not evaluate scientific truth or publishability.",
                },
            ],
            "manuscriptScope": "workflow_smoke_test_only",
        }
        path = stage_dir / "claim_reconciliation.json"
        write_json(path, reconciliation)
        self.context["claimReconciliation"] = reconciliation
        self.write_stage_status("claim_reconciliation", title, index, [path], claim_status=WORKFLOW_CLAIM_STATUS, summary="Workflow claim closed; scientific claim open.")

    def stage_manuscript_draft(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("manuscript_draft")
        manuscript = f"""# AutoPhysicist Skeleton Workflow Smoke Test

## Abstract

This document is not a physics manuscript. It is a skeleton-mode artifact showing that the AutoPhysicist runtime spine can carry an input source through reference intake, claim contracts, toy derivation, toy program execution, evidence reconciliation, review, routing, export, and final reporting.

## Claim Scope

The only closed claim is a workflow claim: the skeleton runner completed the stage spine for run `{self.run_id}`. No scientific claim is closed.

## Methods

The run used a deterministic toy relation, `y = 2*x + 1`, to validate derivation-contract, code-generation, and program-execution plumbing.

## Evidence Status

- Workflow trace: closed for smoke test.
- Scientific novelty: open.
- Scientific derivation: open.
- Scientific computation: open.
- Journal readiness: not ready.

## Conclusion

The skeleton flow is suitable for testing orchestration and artifact contracts. It is not suitable for scientific submission without replacing the toy stages with real source understanding, evidence checks, derivation, computation, and review.
"""
        md_path = stage_dir / "manuscript.tex"
        write_text(md_path, manuscript)
        self.context["manuscriptPath"] = self.rel(md_path)
        self.write_stage_status("manuscript_draft", title, index, [md_path], summary="Skeleton manuscript draft written.")

    def stage_export_paper(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("export_paper")
        tex_path = stage_dir / "paper.tex"
        manifest_path = stage_dir / "export_manifest.json"
        run_id_tex = latex_escape(self.run_id)
        tex = textwrap.dedent(
            rf"""
            \documentclass[11pt]{{article}}
            \usepackage[margin=1in]{{geometry}}
            \usepackage{{hyperref}}
            \title{{AutoPhysicist Skeleton Workflow Smoke Test}}
            \author{{AutoPhysicist Skeleton Runner}}
            \date{{{utc_now()}}}
            \begin{{document}}
            \maketitle
            \begin{{abstract}}
            This is a workflow smoke-test export, not a physics manuscript. It verifies that the skeleton runtime can export a structured \LaTeX{{}} artifact while keeping scientific claims open.
            \end{{abstract}}
            \section{{Scope}}
            Run id: \texttt{{{run_id_tex}}}. The only closed claim is workflow completion. No scientific claim is evaluated or closed.
            \section{{Toy Runtime}}
            The deterministic toy relation is \(y = 2x + 1\). It is used only to test code generation and program execution.
            \section{{Status}}
            Journal readiness: not ready. Recommended destination: internal workflow test or arXiv-only placeholder after real content is added.
            \end{{document}}
            """
        ).strip()
        write_text(tex_path, tex)
        pdflatex = shutil.which("pdflatex")
        pdf_status = "skipped_pdflatex_not_found"
        pdf_path = None
        if pdflatex:
            proc = subprocess.run([pdflatex, "-interaction=nonstopmode", tex_path.name], cwd=stage_dir, text=True, capture_output=True)
            write_text(stage_dir / "pdflatex_stdout.txt", proc.stdout)
            write_text(stage_dir / "pdflatex_stderr.txt", proc.stderr)
            if proc.returncode == 0 and (stage_dir / "paper.pdf").exists():
                pdf_status = "compiled"
                pdf_path = self.rel(stage_dir / "paper.pdf")
            else:
                pdf_status = "compile_failed"
        manifest = {
            "exportStatus": "completed",
            "texPath": self.rel(tex_path),
            "pdfStatus": pdf_status,
            "pdfPath": pdf_path,
            "scientificClaimClosed": False,
        }
        write_json(manifest_path, manifest)
        artifacts = [tex_path, manifest_path]
        if pdf_path:
            artifacts.append(stage_dir / "paper.pdf")
        self.context["exportManifest"] = self.rel(manifest_path)
        self.write_stage_status("export_paper", title, index, artifacts, summary="TeX export completed.")

    def stage_prd_style_review(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("prd_style_review")
        review = {
            "manuscriptReadiness": "not_ready",
            "reviewVerdict": "workflow_complete_but_science_open",
            "blockingIssues": ["No scientific claim evaluated", "No real novelty check", "No real evidence closure"],
            "route": "repair_router",
        }
        path = stage_dir / "prd_style_review.json"
        write_json(path, review)
        self.write_stage_status("prd_style_review", title, index, [path], open_issues=review["blockingIssues"], summary="Manuscript readiness rejected.")

    def stage_journal_fit_review(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("journal_fit_review")
        review = {
            "recommendedTier": "internal_workflow_test",
            "arxivReadiness": "not_ready_as_science",
            "reason": "Skeleton artifact proves process plumbing, not scientific content.",
            "route": "final_report",
        }
        path = stage_dir / "journal_fit_review.json"
        write_json(path, review)
        self.write_stage_status("journal_fit_review", title, index, [path], summary="Journal fit set to internal workflow test.")

    def stage_repair_router(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("repair_router")
        route = {
            "routerDecision": "continue_to_journal_fit_review",
            "finalDecision": "workflow_complete_scientific_claims_open",
            "repairNeeded": False,
            "futureRealModeRepairTargets": [
                "source_resolution",
                "novelty_context_check",
                "derivation_execution",
                "program_execution",
                "claim_reconciliation",
            ],
        }
        path = stage_dir / "repair_router.json"
        write_json(path, route)
        self.context["routerDecision"] = route
        self.write_stage_status("repair_router", title, index, [path], claim_status=WORKFLOW_CLAIM_STATUS, summary="Skeleton run routed to journal-fit review.")

    def stage_final_report(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("final_report")
        stages = [{"stageId": sid, "stageTitle": stage_title, "status": self.context["stageStatuses"].get(sid)} for sid, stage_title in STAGES]
        report = {
            "runId": self.run_id,
            "finalStatus": "workflow_complete_scientific_claims_open",
            "stageCount": len(STAGES),
            "stages": stages,
            "closedClaims": ["C1 workflow completion"],
            "openClaims": ["C2 scientific publishability"],
            "nextRealModeWork": [
                "Replace source stubs with real source resolution and digest.",
                "Replace toy derivation with API-owned derivation contracts.",
                "Replace toy program with evidence-bound calculation kernels.",
                "Make claim reconciliation enforce real evidence closure.",
            ],
        }
        json_path = stage_dir / "final_report.json"
        md_path = stage_dir / "final_report.tex"
        write_json(json_path, report)
        stage_lines = "\n".join(f"- {item['stageTitle']}: {item['status']}" for item in stages)
        write_text(
            md_path,
            f"""# Final Report

Run id: `{self.run_id}`

Final status: `workflow_complete_scientific_claims_open`

## Stage Status

{stage_lines}

## Claims

- Closed: C1 workflow completion.
- Open: C2 scientific publishability.

## Next Real-Mode Work

- Replace source stubs with real source resolution and digest.
- Replace toy derivation with API-owned derivation contracts.
- Replace toy program with evidence-bound calculation kernels.
- Make claim reconciliation enforce real evidence closure.
""",
        )
        self.write_stage_status("final_report", title, index, [json_path, md_path], claim_status=WORKFLOW_CLAIM_STATUS, summary="Final skeleton report written.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the AutoPhysicist v2 skeleton workflow.")
    parser.add_argument("--source", default="arXiv:0000.00000", help="Input source label, arXiv id, URL, file path, or free-form idea.")
    parser.add_argument("--source-type", default="freeform", choices=["arxiv", "pdf", "tex", "url", "freeform"], help="Input source type.")
    parser.add_argument("--run-id", default=None, help="Optional deterministic run id.")
    args = parser.parse_args()

    run = SkeletonRun(source=args.source, source_type=args.source_type, run_id=args.run_id)
    run_dir = run.run()
    print(str(run_dir))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
