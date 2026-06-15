from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


PROJECT_ROOT = Path(__file__).resolve().parents[1]
ARXIV_LAST_CALL_TS = 0.0
ARXIV_RATE_LIMITED_UNTIL = 0.0
ARXIV_MIN_INTERVAL_SECONDS = 3.2
ARXIV_TIMEOUT_SECONDS = 15
ARXIV_MAX_VARIANTS = 2
ARXIV_MAX_ATTEMPTS = 2
ARXIV_RATE_LIMIT_COOLDOWN_SECONDS = 90
ARXIV_USER_AGENT = "AutoPhysicistSkeleton/0.1 (workflow test; contact: privacy-redacted@example.invalid)"
LLM_MAX_ATTEMPTS = 4
LLM_RETRY_BASE_SECONDS = 20
LLM_TIMEOUT_SECONDS = 600

EARLY_STAGES = [
    ("reference_intake", "Reference Intake"),
    ("source_resolution", "Source Resolution"),
    ("source_digest", "Source Digest"),
    ("literature_survey", "Literature Survey"),
    ("idea_generation", "Idea Generation"),
    ("novelty_context_check", "Novelty Context Check"),
    ("research_target_contract", "Research Target Contract"),
]


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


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


def write_markdown_pdf(markdown_path: Path, title: str) -> dict[str, Any]:
    pdf_path = markdown_path.with_suffix(".pdf")
    manifest_path = markdown_path.with_name(f"{markdown_path.stem}_pdf_manifest.json")
    pandoc = shutil.which("pandoc")
    xelatex = shutil.which("xelatex")
    manifest: dict[str, Any] = {
        "title": title,
        "markdownPath": str(markdown_path),
        "pdfPath": str(pdf_path),
        "status": "skipped",
        "engine": None,
    }
    if not pandoc:
        manifest["status"] = "skipped_pandoc_not_found"
        write_json(manifest_path, manifest)
        return manifest
    cmd = [
        pandoc,
        markdown_path.name,
        "-o",
        pdf_path.name,
        "--pdf-engine",
        "xelatex" if xelatex else "pdflatex",
        "-V",
        "geometry:margin=1in",
        "-V",
        f"title={title}",
    ]
    proc = subprocess.run(cmd, cwd=markdown_path.parent, text=True, capture_output=True)
    write_text(markdown_path.with_name(f"{markdown_path.stem}_pandoc_stdout.txt"), proc.stdout)
    write_text(markdown_path.with_name(f"{markdown_path.stem}_pandoc_stderr.txt"), proc.stderr)
    manifest["engine"] = "pandoc+xelatex" if xelatex else "pandoc+pdflatex"
    manifest["returnCode"] = proc.returncode
    manifest["status"] = "compiled" if proc.returncode == 0 and pdf_path.exists() else "compile_failed"
    write_json(manifest_path, manifest)
    return manifest


def listify(value: Any) -> list[str]:
    if value is None or value == "":
        return []
    if isinstance(value, list):
        return [str(item) for item in value if str(item).strip()]
    return [str(value)]


def add_field(lines: list[str], label: str, value: Any) -> None:
    items = listify(value)
    if not items:
        lines.append(f"- {label}:")
    elif len(items) == 1:
        lines.append(f"- {label}: {items[0]}")
    else:
        lines.append(f"- {label}:")
        for item in items:
            lines.append(f"  - {item}")


def humanize_recommendation(recommendation: Any, *, risk: str, safe: Any) -> str:
    text = str(recommendation or "").strip()
    normalized = re.sub(r"[^a-z]", "", text.lower())
    machine_tokens = {
        "safefortargetcontract",
        "safetocontinue",
        "safetocontinueideaids",
        "true",
        "false",
    }
    if risk == "high":
        return "Do not proceed automatically; requires explicit human override after targeted literature and feasibility review."
    if normalized in machine_tokens or (normalized.startswith("safe") and len(normalized) <= 28):
        if safe is True or str(safe).strip().lower() == "true":
            return "Can proceed to target-contract drafting; final novelty still requires literature review."
        return "Do not proceed automatically; revise the idea or perform the required checks first."
    if normalized in {"explicithumanselection", "explicithumanselectionbeforeproceeding"}:
        return "Requires explicit human selection before proceeding."
    return text or "No recommendation provided."


def unique_nonempty(items: list[str]) -> list[str]:
    seen = set()
    result = []
    for item in items:
        text = str(item).strip()
        if not text:
            continue
        key = re.sub(r"\s+", " ", text.lower())
        if key in seen:
            continue
        seen.add(key)
        result.append(text)
    return result


def is_not_applicable_item(text: str) -> bool:
    normalized = re.sub(r"[^a-z0-9]+", " ", str(text).lower()).strip()
    return (
        normalized in {"na", "n a", "none", "not applicable", "not applicable at this stage"}
        or normalized.startswith("not applicable")
        or normalized.startswith("no direct experimental")
    )


def looks_theory_benchmark(text: str) -> bool:
    lowered = str(text).lower()
    theory_keywords = [
        "theory",
        "theoretical",
        "simulation",
        "numerical",
        "computed",
        "calculation",
        "reference calculation",
        "benchmark",
        "theory benchmark",
        "model benchmark",
        "reference table",
        "derived quantity",
        "extrapolation",
        "fit result",
    ]
    return any(keyword in lowered for keyword in theory_keywords)


def looks_experimental_dataset(text: str) -> bool:
    lowered = str(text).lower()
    experiment_keywords = [
        "experiment",
        "experimental",
        "measurement",
        "measured",
        "collaboration",
        "facility",
        "detector",
        "observatory",
        "survey",
        "instrument",
        "beamline",
        "trial",
        "catalog",
        "release",
        "archive",
    ]
    return any(keyword in lowered for keyword in experiment_keywords)


def looks_vague_comparison_target(text: str) -> bool:
    lowered = re.sub(r"\s+", " ", str(text).lower()).strip()
    if re.search(r"\bdata\s*set\s*\d+\b", lowered) or re.search(r"\bdataset\s*\d+\b", lowered):
        return True
    vague_phrases = [
        "experimental data",
        "theoretical data",
        "simulation data",
        "benchmark data",
        "existing data",
        "available data",
        "public data",
        "reference data",
        "published data",
        "external data",
    ]
    if any(phrase in lowered for phrase in vague_phrases):
        return True
    return False


def looks_placeholder_evidence_item(text: str) -> bool:
    lowered = re.sub(r"\s+", " ", str(text).lower()).strip()
    if not lowered:
        return True
    placeholder_patterns = [
        r"\bdata\s*set\s*\d+\b",
        r"\bdataset\s*\d+\b",
        r"\bsource\s*\d+\b",
        r"\bbenchmark\s*\d+\b",
        r"\btable\s*\d+\b",
    ]
    if any(re.search(pattern, lowered) for pattern in placeholder_patterns):
        return True
    placeholder_phrases = {
        "dataset",
        "data set",
        "benchmark",
        "external data",
        "public data",
        "published data",
        "available data",
        "simulation data",
        "experimental data",
        "theoretical data",
    }
    return lowered in placeholder_phrases


def contains_placeholder_evidence(text: Any) -> bool:
    return any(looks_placeholder_evidence_item(item) for item in listify(text))


def looks_vague_data_acquisition_plan(text: str) -> bool:
    lowered = re.sub(r"\s+", " ", str(text).lower()).strip()
    vague_patterns = [
        "search for data",
        "search for additional",
        "search for and obtain",
        "obtain dataset",
        "obtain data set",
        "obtain data",
        "collect data",
        "gather data",
        "find data",
        "retrieve data",
        "available datasets",
        "public datasets",
    ]
    return any(pattern in lowered for pattern in vague_patterns)


def defer_evidence_to_data_need_check(contract: dict[str, Any], reason: str) -> None:
    contract["evidenceReadiness"] = "deferred_to_data_need_check"
    contract["evidenceDeferralReason"] = reason
    contract["comparisonTargets"] = []
    contract["candidateExperimentalDatasets"] = []
    contract["candidateTheoryBenchmarks"] = []
    contract["dataComparisonType"] = "no_external_data_initial_diagnostic"
    contract["dataAcquisitionPlan"] = (
        "Deferred to Data-Need Check. The next stage must identify concrete sources, releases, tables, "
        "observable definitions, parameter ranges, and uncertainty information before any external comparison is assumed."
    )
    contract["dataAvailabilityCaveat"] = (
        "No external dataset or benchmark is assumed at the target-contract stage. Evidence-dependent comparisons, "
        "dataset counts, and figure/table plans must be confirmed by Data-Need Check before execution."
    )
    contract["expectedFiguresOrTables"] = []
    contract["minimumViableStudy"] = (
        "A bounded target definition and source-independent diagnostic plan. External comparison scope is deferred "
        "until Data-Need Check confirms concrete sources and comparability."
    )
    contract["minimalEvidencePlan"] = (
        "Data-Need Check must first confirm concrete external evidence sources, observable definitions, parameter ranges, "
        "and uncertainty information. Until then, the contract should not assume any external comparison."
    )
    contract["likelyDataNeeds"] = "To be determined by Data-Need Check."
    contract["analysisPlan"] = [
        "Fix the target observables and scope boundary without assuming external data availability.",
        "Pass the required observable and comparison requirements to Data-Need Check.",
        "Proceed to derivation or computation only after concrete evidence sources are confirmed.",
        "If Data-Need Check fails, revise the target scope or return to idea generation.",
    ]
    contract["comparisonProtocol"] = (
        "Deferred to Data-Need Check. A comparison protocol can be written only after concrete evidence sources, "
        "observable definitions, and compatibility requirements are confirmed."
    )
    contract["successCriteria"] = (
        "At this stage, success means a bounded, falsifiable target that can be handed to Data-Need Check without "
        "assuming unverified datasets or benchmarks."
    )
    contract["decisionCriteria"] = (
        "Proceed only if Data-Need Check confirms at least one concrete and comparable evidence source, or if the user "
        "accepts an internal diagnostic study."
    )
    contract["fallbackPlan"] = (
        "If Data-Need Check cannot confirm suitable evidence sources, revise the target into an internal diagnostic "
        "or return to idea generation."
    )
    contract["stopConditions"] = (
        "Stop before derivation or computation if Data-Need Check cannot confirm concrete evidence sources and the user "
        "does not accept an internal diagnostic scope."
    )


def expand_vague_benchmark_target(item: str) -> str:
    return (
        "Theory or benchmark comparison candidate to verify: "
        f"{item}. Confirm provenance, observable definition, parameter range, uncertainty information, "
        "and whether it is suitable for calibration, validation, or qualitative comparison."
    )


def normalize_data_comparison_fields(contract: dict[str, Any]) -> None:
    if str(contract.get("evidenceReadiness", "")).strip().lower() == "deferred_to_data_need_check":
        defer_evidence_to_data_need_check(
            contract,
            str(contract.get("evidenceDeferralReason") or "Evidence sources are deferred to Data-Need Check."),
        )
        return

    experimental_raw = listify(contract.get("candidateExperimentalDatasets"))
    theory_raw = listify(contract.get("candidateTheoryBenchmarks"))
    experimental = []
    moved_to_theory = []

    for item in experimental_raw:
        if is_not_applicable_item(item):
            continue
        if looks_theory_benchmark(item) and not looks_experimental_dataset(item):
            moved_to_theory.append(item)
        else:
            experimental.append(item)

    theory = unique_nonempty(
        [item for item in theory_raw + moved_to_theory if not looks_placeholder_evidence_item(item)]
    )
    experimental = unique_nonempty(
        [item for item in experimental if not looks_placeholder_evidence_item(item)]
    )
    had_placeholder_evidence = any(
        looks_placeholder_evidence_item(item)
        for item in experimental_raw + theory_raw + listify(contract.get("comparisonTargets"))
    )

    if experimental:
        contract["candidateExperimentalDatasets"] = experimental
    else:
        contract["candidateExperimentalDatasets"] = [
            "Not applicable for the minimum viable study unless the user chooses a phenomenological proxy comparison."
        ]
    contract["candidateTheoryBenchmarks"] = theory

    if not contract.get("dataComparisonType"):
        protocol = str(contract.get("comparisonProtocol", "")).lower()
        if experimental and ("proxy" in protocol or theory):
            contract["dataComparisonType"] = "phenomenological_proxy_comparison"
        elif experimental:
            contract["dataComparisonType"] = "direct_experimental_comparison"
        elif theory:
            contract["dataComparisonType"] = "theory_benchmark_comparison"
        else:
            contract["dataComparisonType"] = "no_external_data_initial_diagnostic"

    comparison_targets = unique_nonempty(listify(contract.get("comparisonTargets")))
    comparison_targets = [
        target for target in comparison_targets if not looks_placeholder_evidence_item(target)
    ]
    target_needs_rebuild = (
        not comparison_targets
        or all(looks_vague_comparison_target(target) for target in comparison_targets)
    )
    if target_needs_rebuild:
        comparison_targets = []
        comparison_targets.extend(f"Experimental/proxy comparison: {item}" for item in experimental)
        comparison_targets.extend(expand_vague_benchmark_target(item) for item in theory)
        if not comparison_targets:
            comparison_targets = ["Internal diagnostic comparison only; no external dataset selected yet."]
        contract["comparisonTargets"] = comparison_targets
    else:
        contract["comparisonTargets"] = comparison_targets

    if had_placeholder_evidence and not (experimental or theory):
        defer_evidence_to_data_need_check(
            contract,
            "The model proposed placeholder evidence labels rather than concrete named sources.",
        )
        return

    if looks_vague_data_acquisition_plan(str(contract.get("dataAcquisitionPlan", ""))):
        source_list = theory + experimental
        if source_list:
            contract["dataAcquisitionPlan"] = (
                "First verify and retrieve the named candidate comparison sources: "
                + "; ".join(source_list)
                + ". For each source, record the observable definition, parameter grid, "
                "normalization convention, uncertainty information, and whether the table is suitable for calibration, validation, or proxy comparison."
            )

    if not contract.get("dataAvailabilityCaveat"):
        contract["dataAvailabilityCaveat"] = (
            "External datasets or benchmarks listed here are candidates to verify at the next data-need check; "
            "the contract does not assume they are already available or directly comparable."
        )


def read_text_lossy(path: Path, limit_chars: int = 120_000) -> str:
    raw = path.read_bytes()
    for encoding in ("utf-8", "utf-8-sig", "gb18030", "latin-1"):
        try:
            text = raw.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    else:
        text = raw.decode("utf-8", errors="replace")
    return text[:limit_chars]


def compact_latex(tex: str, limit_chars: int = 60_000) -> str:
    text = re.sub(r"%.*", "", tex)
    text = re.sub(r"\\(cite|ref|label|eqref)\{[^}]*\}", "", text)
    text = re.sub(r"\\[a-zA-Z]+\*?(?:\[[^\]]*\])?(?:\{([^{}]*)\})?", lambda m: m.group(1) or " ", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip()[:limit_chars]


def extract_title_abstract(tex: str) -> dict[str, str]:
    title_match = re.search(r"\\title\{(?P<title>.*?)\}", tex, re.S)
    abstract_match = re.search(r"\\begin\{abstract\}(?P<abstract>.*?)\\end\{abstract\}", tex, re.S)
    title = re.sub(r"\s+", " ", title_match.group("title")).strip() if title_match else ""
    abstract = re.sub(r"\s+", " ", abstract_match.group("abstract")).strip() if abstract_match else ""
    return {"title": title, "abstract": abstract}


def extract_json_object(text: str) -> dict[str, Any]:
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    start = text.find("{")
    end = text.rfind("}")
    if start >= 0 and end > start:
        return json.loads(text[start : end + 1])
    raise ValueError("API response did not contain a JSON object")


class KimiClient:
    def __init__(self, model: str, base_url: str, api_key_env: str) -> None:
        self.model = model
        self.base_url = base_url.rstrip("/")
        self.api_key_env = api_key_env
        self.api_key = os.environ.get(api_key_env, "").strip()
        if not self.api_key:
            raise RuntimeError(f"Missing API key env var: {api_key_env}")

    def chat_json(self, *, system: str, prompt: str, temperature: float = 0.2, max_tokens: int = 4096, json_mode: bool = False) -> tuple[dict[str, Any], str]:
        if self.model.lower().startswith("kimi-k2"):
            temperature = 1.0
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/chat/completions",
            data=data,
            method="POST",
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
        )
        last_error = ""
        for attempt in range(LLM_MAX_ATTEMPTS):
            try:
                with urllib.request.urlopen(req, timeout=LLM_TIMEOUT_SECONDS) as response:
                    raw = response.read().decode("utf-8")
                parsed_response = json.loads(raw)
                choices = parsed_response.get("choices") or []
                if not choices:
                    raise ValueError(f"API response had no choices: {raw[:1000]}")
                content = choices[0].get("message", {}).get("content", "")
                if not content:
                    raise ValueError(f"API response had empty content: {raw[:1000]}")
                return extract_json_object(content), content
            except urllib.error.HTTPError as exc:
                body = exc.read().decode("utf-8", errors="replace")
                last_error = f"API HTTP {exc.code}: {body[:2000]}"
                retryable = exc.code in {408, 409, 425, 429, 500, 502, 503, 504} or "overloaded" in body.lower()
                if retryable and attempt < LLM_MAX_ATTEMPTS - 1:
                    time.sleep(LLM_RETRY_BASE_SECONDS * (attempt + 1))
                    continue
                raise RuntimeError(last_error) from exc
            except Exception as exc:
                last_error = f"API request failed: {exc}"
                if attempt < LLM_MAX_ATTEMPTS - 1:
                    time.sleep(LLM_RETRY_BASE_SECONDS * (attempt + 1))
                    continue
                raise RuntimeError(last_error) from exc
        else:
            raise RuntimeError(last_error or "API request failed")


def arxiv_query_variants(query: str) -> list[str]:
    stopwords = {
        "the", "and", "for", "with", "from", "into", "using", "study", "studies",
        "model", "models", "data", "analysis", "different", "various", "under",
        "between", "near", "based", "source", "article", "project", "toward",
    }
    words = re.findall(r"[A-Za-z][A-Za-z0-9+-]*", query.lower())
    specific = [word for word in words if word not in stopwords and len(word) > 2]
    if len(specific) < 2:
        specific = [word for word in words if word not in stopwords and len(word) > 2]
    specific = specific[:5]
    variants: list[str] = []
    if specific:
        variants.append(" AND ".join(f"all:{word}" for word in specific[:4]))
    if not variants:
        short_phrase = " ".join(words[:5])
        if short_phrase:
            variants.append(f'all:"{short_phrase}"')
    return list(dict.fromkeys(variants))[:ARXIV_MAX_VARIANTS]


def arxiv_request(search_query: str, query_label: str, max_results: int) -> tuple[list[dict[str, str]], str | None, str]:
    global ARXIV_LAST_CALL_TS, ARXIV_RATE_LIMITED_UNTIL
    now = time.time()
    if now < ARXIV_RATE_LIMITED_UNTIL:
        return [], f"skipped_due_to_recent_rate_limit_until={int(ARXIV_RATE_LIMITED_UNTIL)}", ""
    elapsed = time.time() - ARXIV_LAST_CALL_TS
    if elapsed < ARXIV_MIN_INTERVAL_SECONDS:
        time.sleep(ARXIV_MIN_INTERVAL_SECONDS - elapsed)
    encoded = urllib.parse.urlencode({
        "search_query": search_query,
        "start": 0,
        "max_results": max_results,
        "sortBy": "relevance",
        "sortOrder": "descending",
    })
    url = f"https://export.arxiv.org/api/query?{encoded}"
    req = urllib.request.Request(url, headers={"User-Agent": ARXIV_USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=ARXIV_TIMEOUT_SECONDS) as response:
            ARXIV_LAST_CALL_TS = time.time()
            xml_text = response.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        ARXIV_LAST_CALL_TS = time.time()
        body = exc.read().decode("utf-8", errors="replace")[:500]
        if exc.code == 429:
            ARXIV_RATE_LIMITED_UNTIL = time.time() + ARXIV_RATE_LIMIT_COOLDOWN_SECONDS
        return [], f"HTTP {exc.code}: {body or exc.reason}", url
    except Exception as exc:
        ARXIV_LAST_CALL_TS = time.time()
        return [], str(exc), url
    root = ET.fromstring(xml_text)
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    results: list[dict[str, str]] = []
    for entry in root.findall("atom:entry", ns):
        title = (entry.findtext("atom:title", default="", namespaces=ns) or "").strip()
        summary = (entry.findtext("atom:summary", default="", namespaces=ns) or "").strip()
        link = entry.findtext("atom:id", default="", namespaces=ns) or ""
        published = entry.findtext("atom:published", default="", namespaces=ns) or ""
        results.append({
            "query": query_label,
            "searchQuery": search_query,
            "title": re.sub(r"\s+", " ", title),
            "summary": re.sub(r"\s+", " ", summary)[:700],
            "url": link,
            "published": published,
        })
    return results, None, url


def arxiv_search(query: str, max_results: int = 5) -> list[dict[str, str]]:
    errors: list[dict[str, str]] = []
    no_matches: list[dict[str, str]] = []
    for variant_index, search_query in enumerate(arxiv_query_variants(query)):
        for attempt in range(ARXIV_MAX_ATTEMPTS):
            results, error, url = arxiv_request(search_query, query, max_results)
            if results:
                return results
            if error is None:
                no_matches.append({
                    "query": query,
                    "searchQuery": search_query,
                    "result": "no_matches",
                    "url": url,
                })
                break
            errors.append({
                "query": query,
                "searchQuery": search_query,
                "variantIndex": str(variant_index),
                "attempt": str(attempt + 1),
                "error": error,
                "url": url,
            })
            if "429" in error or error.startswith("skipped_due_to_recent_rate_limit"):
                return errors[-1:]
            if attempt < ARXIV_MAX_ATTEMPTS - 1 and "timed out" in error.lower():
                time.sleep(6.0 * (attempt + 1))
            else:
                break
    if no_matches:
        return no_matches[:2]
    return errors[-3:] if errors else [{"query": query, "error": "no_query_variants"}]


def summarize_arxiv_search_health(search_results: dict[str, list[dict[str, str]]]) -> dict[str, dict[str, Any]]:
    health: dict[str, dict[str, Any]] = {}
    for idea_id, rows in search_results.items():
        match_count = sum(1 for row in rows if row.get("title") and row.get("url"))
        no_match_count = sum(1 for row in rows if row.get("result") == "no_matches")
        errors = [row.get("error", "") for row in rows if row.get("error")]
        if match_count:
            status = "matches_found"
        elif no_match_count and not errors:
            status = "no_matches"
        elif no_match_count and errors:
            status = "partial_unavailable"
        elif errors:
            status = "unavailable"
        else:
            status = "not_searched"
        health[idea_id] = {
            "status": status,
            "matchCount": match_count,
            "noMatchCount": no_match_count,
            "errorCount": len(errors),
            "errors": errors[:3],
        }
    return health


class EarlyApiRun:
    def __init__(self, source: Path, run_id: str | None, client: KimiClient, novelty_client: KimiClient | None = None) -> None:
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        self.source = source.resolve()
        self.run_id = run_id or f"early_api_{timestamp}_{slugify(self.source.stem)}"
        self.run_dir = PROJECT_ROOT / "runs" / self.run_id
        self.client = client
        self.novelty_client = novelty_client or client
        self.state: dict[str, Any] = {
            "runId": self.run_id,
            "mode": "early_api_until_novelty",
            "sourcePath": str(self.source),
            "stageOrder": [{"stageId": sid, "stageTitle": title} for sid, title in EARLY_STAGES],
            "stageStatuses": {},
            "stageArtifacts": {},
            "createdAt": utc_now(),
            "api": {
                "provider": "moonshot-compatible",
                "model": client.model,
                "baseUrl": client.base_url,
                "apiKeyEnv": client.api_key_env,
                "noveltyModel": (novelty_client or client).model,
            },
        }

    def rel(self, path: Path) -> str:
        return str(path.relative_to(self.run_dir)).replace("\\", "/")

    def stage_dir(self, stage_id: str) -> Path:
        return self.run_dir / "stages" / stage_id

    def write_status(self, stage_id: str, title: str, index: int, artifacts: list[Path], summary: str, open_issues: list[str] | None = None) -> None:
        payload = {
            "schemaVersion": "early-api-stage-v1",
            "runId": self.run_id,
            "mode": "early_api_until_novelty",
            "stageId": stage_id,
            "stageTitle": title,
            "stageIndex": index,
            "status": "passed",
            "summary": summary,
            "artifacts": [self.rel(path) for path in artifacts],
            "openIssues": open_issues or [],
            "nextStage": EARLY_STAGES[index + 1][0] if index + 1 < len(EARLY_STAGES) else None,
            "createdAt": utc_now(),
        }
        status_path = self.stage_dir(stage_id) / "stage_status.json"
        write_json(status_path, payload)
        self.state["stageStatuses"][stage_id] = "passed"
        self.state["stageArtifacts"][stage_id] = payload["artifacts"] + [self.rel(status_path)]

    def write_state(self, current_stage: str) -> None:
        payload = {**self.state, "currentStage": current_stage, "updatedAt": utc_now()}
        write_json(self.run_dir / "state.json", payload)

    def run(self) -> Path:
        self.run_dir.mkdir(parents=True, exist_ok=True)
        self.reference_intake(0, "Reference Intake")
        self.source_resolution(1, "Source Resolution")
        self.source_digest(2, "Source Digest")
        self.literature_survey(3, "Literature Survey")
        self.idea_generation(4, "Idea Generation")
        self.novelty_context_check(5, "Novelty Context Check")
        self.research_target_contract(6, "Research Target Contract")
        self.write_state("stopped_after_research_target_contract")
        return self.run_dir

    def reference_intake(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("reference_intake")
        payload = {
            "inputKind": "file",
            "sourcePath": str(self.source),
            "exists": self.source.exists(),
            "fileSizeBytes": self.source.stat().st_size if self.source.exists() else None,
            "stopAfter": "research_target_contract",
        }
        path = stage_dir / "reference_intake.json"
        write_json(path, payload)
        self.write_status("reference_intake", title, index, [path], "Input file recorded.")
        self.write_state("reference_intake")

    def source_resolution(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("source_resolution")
        copied = stage_dir / "source" / self.source.name
        copied.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(self.source, copied)
        raw = read_text_lossy(self.source)
        meta = extract_title_abstract(raw)
        source_text = compact_latex(raw)
        text_path = stage_dir / "source_text.txt"
        json_path = stage_dir / "source_resolution.json"
        write_text(text_path, source_text)
        write_json(json_path, {
            "resolved": True,
            "sourceCopy": self.rel(copied),
            "sourceText": self.rel(text_path),
            "title": meta["title"],
            "abstract": meta["abstract"],
        })
        self.state["sourceMeta"] = meta
        self.state["sourceTextPath"] = self.rel(text_path)
        self.write_status("source_resolution", title, index, [json_path, text_path, copied], "TeX source copied and compacted.")
        self.write_state("source_resolution")

    def source_digest(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("source_digest")
        source_text = (self.run_dir / self.state["sourceTextPath"]).read_text(encoding="utf-8")
        meta = self.state.get("sourceMeta", {})
        prompt = f"""
Return one JSON object only. Read this physics source summary and produce a compact source digest for early-stage AutoPhysicist idea generation.

Required keys:
- sourceTitle
- oneParagraphSummary
- physicsDomain
- keyObjects
- likelyMethods
- reusableEvidence
- limitationsForIdeaGeneration
- searchKeywords: 6-10 short keyword strings

Title: {meta.get("title", "")}
Abstract: {meta.get("abstract", "")}
Source excerpt:
{source_text[:18000]}
"""
        parsed, raw = self.client.chat_json(
            system="You are a careful physics research assistant. Return valid compact JSON only.",
            prompt=prompt,
            temperature=0.1,
            max_tokens=3000,
            json_mode=not self.client.model.lower().startswith("kimi-k2"),
        )
        json_path = stage_dir / "source_digest.json"
        raw_path = stage_dir / "source_digest_raw.txt"
        prompt_path = stage_dir / "source_digest_prompt.txt"
        write_text(prompt_path, prompt)
        write_text(raw_path, raw)
        write_json(json_path, parsed)
        self.state["sourceDigest"] = parsed
        self.write_status("source_digest", title, index, [json_path, raw_path, prompt_path], "API source digest generated.")
        self.write_state("source_digest")

    def literature_survey(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("literature_survey")
        digest = self.state["sourceDigest"]
        prompt = f"""
Return one JSON object only. Produce a compact early literature survey for source-guided theory/phenomenology idea generation.

Purpose:
- Help later idea generation avoid merely repeating the source article.
- Identify nearby work at the level of topics, methods, observables, and evidence types.
- Do not claim final novelty or exhaustive coverage.

Rules:
- Do not fabricate exact citations. Name a paper, author, arXiv id, DOI, collaboration, or journal only when you are confident.
- If exact citations are uncertain, use topic-level literature anchors instead.
- Keep the survey domain-aware but not tied to one fixed database.
- Separate source facts from broader literature context.
- Prefer concrete overlap warnings and opportunity gaps over generic praise.

Required JSON keys:
- reportMarkdown: complete human-readable markdown for the Literature Survey PDF. This must be authored by the API; the local runner will only save and render it.
- surveySummary
- sourceArticlePosition: 2-4 bullet strings describing where the source sits in the field
- closestLiteratureAnchors: array of 4-8 objects with keys:
  - anchor
  - anchorType: exact_reference | topic_area | dataset_or_benchmark | method_family
  - relationToSource
  - relevanceForNewIdeas
  - confidence: high | medium | low
- overlapWarnings: array of strings
- opportunityGaps: array of strings
- reusableMethodsOrEvidence: array of strings
- ideaGenerationGuidance: array of strings
- surveyLimitations

Source digest:
{json.dumps(digest, ensure_ascii=False, indent=2)}
"""
        parsed, raw = self.client.chat_json(
            system="You are a careful physics literature-survey assistant. Return valid compact JSON only.",
            prompt=prompt,
            temperature=0.15,
            max_tokens=4200,
            json_mode=not self.client.model.lower().startswith("kimi-k2"),
        )
        json_path = stage_dir / "literature_survey.json"
        raw_path = stage_dir / "literature_survey_raw.txt"
        prompt_path = stage_dir / "literature_survey_prompt.txt"
        summary_path = stage_dir / "literature_survey.tex"
        write_text(prompt_path, prompt)
        write_text(raw_path, raw)
        write_json(json_path, parsed)

        report_markdown = str(parsed.get("reportMarkdown", "")).strip()
        write_text(summary_path, report_markdown or "# Literature Survey\n\nAPI did not provide reportMarkdown; PDF generation was skipped.")
        pdf_manifest = write_markdown_pdf(summary_path, "AutoPhysicist Literature Survey") if report_markdown else {"status": "skipped_missing_api_report_markdown"}
        pdf_manifest_path = summary_path.with_name(f"{summary_path.stem}_pdf_manifest.json")
        write_json(pdf_manifest_path, pdf_manifest)
        artifacts = [json_path, raw_path, prompt_path, summary_path, pdf_manifest_path]
        if pdf_manifest.get("status") == "compiled":
            artifacts.append(summary_path.with_suffix(".pdf"))
        self.state["literatureSurvey"] = parsed
        status_summary = "Early API literature survey generated with API-authored readable PDF." if report_markdown else "Early API literature survey JSON generated; PDF skipped because API reportMarkdown was missing."
        self.write_status("literature_survey", title, index, artifacts, status_summary)
        self.write_state("literature_survey")

    def idea_generation(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("idea_generation")
        digest = self.state["sourceDigest"]
        literature = self.state.get("literatureSurvey", {})
        prompt = f"""
Return one JSON object only. Generate 5 theory/phenomenology research project idea cards based on this source digest and early literature survey.

Rules:
- Operating principle: ambitious first, evidence-bounded later. Propose ideas that could become high-quality physics articles if the required evidence can be obtained; later stages will shrink the project if data, derivation, or computation gates show that the full route is unsupported.
- Each idea should be inspired by the source file, but it may extend, reinterpret, generalize, or transfer the source's concepts to a related theory/phenomenology problem.
- Use the literature survey to avoid direct overlap with nearby work and to choose more concrete difference axes.
- If the literature survey flags a likely overlap, do not turn that overlap into an idea unless the idea has a clearly different observable, control parameter, evidence type, or diagnostic purpose.
- Each idea must preserve a clear domain bridge to the source by keeping at least two of the source's core physics objects, methods, regimes, observables, or validation data types central to the project.
- Avoid remote topic transfer based only on a broad keyword. If the source is about a specific physical system, do not jump to an unrelated process unless the source digest itself gives a direct conceptual bridge.
- The source article's primary physical system should remain primary. Prefer changing the regime, observable, validation data, or analysis method over switching to a different phenomenon.
- Do not propose a project centered on a different physical system just because it is in the same broad field.
- Do not generate ideas that are basically the source article again. Avoid generic "refine the model", "improve the model", "extend the same regime map", or "better calibrate the same model" projects unless they introduce a specific new control parameter, observable, data source, consistency test, or physical regime not central in the source.
- Each idea must have a clear difference axis relative to the source article, such as a new physical control parameter, a new observable, a new validation data type, a new bounded consistency check, or a new comparison class.
- If an idea's main novelty can only be described as "more accurate", "broader", "improved", or "refined", replace it with a more distinct idea.
- Each idea must include a concrete source contrast: "The source article does X; this idea instead tests/studies/checks Y."
- The contrast must be understandable to a domain scientist reading only the idea card.
- Do not use vague contrasts such as "it extends the model", "it studies a broader regime", or "it improves accuracy" unless you also state the exact new variable, observable, dataset, or diagnostic question.
- If the source article already studies the same model, same control variables, same observables, and same evidence type, the idea is too similar and must be replaced.
- Each idea should be framed as a project that could plausibly become publishable in a physics SCI journal if the required evidence is obtained.
- Prefer ideas with a possible article-level physics result: a new physical observable, prediction, reconstructed quantity, regime comparison, mechanism test, or theoretical interpretation.
- Do not default to a method audit, residual check, robustness note, or ablation study unless it is clearly subordinate to a physics result that could support a journal manuscript.
- Each idea should include an implicit shrink route: what the full journal target is, what the minimal publishable version is, and what would force downgrade to an arXiv note.
- Each idea must clearly state what is new relative to the source article, and should avoid merely restating the source article's main project.
- Each idea must be honest about evidence needs.

Required JSON keys:
- ideas: array of exactly 5 objects with keys:
  - ideaId
  - title
  - coreQuestion
  - sourceConnection
  - domainContinuity
  - differenceAxis
  - sourceDoes
  - proposedIdeaDoes
  - explicitDifferenceFromSource
  - whyNotTooSimilarToSource
  - newRelativeToSource
  - possibleContribution
  - expectedPublishableResult
  - targetJournalType
  - minimalEvidenceNeeded
  - likelyDataNeeded
  - derivationBurden: low | medium | high
  - computationBurden: low | medium | high
  - mainRisks
  - literatureContextQueries: 2-4 query strings or search prompts, not tied to any fixed database
- selectionAdvice

Source digest:
{json.dumps(digest, ensure_ascii=False, indent=2)}

Early literature survey:
{json.dumps(literature, ensure_ascii=False, indent=2)}
"""
        parsed, raw = self.client.chat_json(
            system="You are AutoPhysicist's early-stage idea-generation agent. Return valid JSON only.",
            prompt=prompt,
            temperature=0.35,
            max_tokens=4500,
            json_mode=not self.client.model.lower().startswith("kimi-k2"),
        )
        json_path = stage_dir / "idea_cards.json"
        raw_path = stage_dir / "idea_generation_raw.txt"
        prompt_path = stage_dir / "idea_generation_prompt.txt"
        write_text(prompt_path, prompt)
        write_text(raw_path, raw)
        write_json(json_path, parsed)
        self.state["ideas"] = parsed.get("ideas", [])
        self.write_status("idea_generation", title, index, [json_path, raw_path, prompt_path], "API generated five idea cards.")
        self.write_state("idea_generation")

    def novelty_context_check(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("novelty_context_check")
        ideas = self.state.get("ideas", [])
        digest = self.state.get("sourceDigest", {})
        literature = self.state.get("literatureSurvey", {})
        method_payload = {
            "mode": "api_autonomous_literature_context",
            "fixedDatabases": [],
            "policy": "The API decides which literature channels, comparison axes, and follow-up searches are relevant. The workflow no longer hard-codes arXiv, INSPIRE, or any single database.",
            "limitations": "This is still an early novelty-context check. If the API cannot verify the literature directly, it must state uncertainty and request follow-up searches instead of claiming final novelty.",
        }
        method_path = stage_dir / "novelty_method.json"
        write_json(method_path, method_payload)
        prompt = f"""
Return one JSON object only. Assess novelty context for these idea cards using the source digest, the early literature survey, and your autonomous literature-context judgment.

Important:
- This is an early novelty context check, not a final literature review.
- Do not restrict yourself to arXiv or INSPIRE. Decide the relevant channels yourself.
- Relevant channels may include preprint servers, bibliographic databases, journal websites, review articles, collaboration papers, conference proceedings, technical reports, dataset repositories, benchmark repositories, or other field-specific sources.
- If an idea appears already directly done, mark it as likely_not_novel.
- If an idea is mainly a generic refinement, improvement, broader application, or recalibration of the source article's main project without a concrete new difference axis, mark it as too_close_to_source and do not clear it for target contract.
- If it appears adjacent but not identical, mark it as plausible_but_needs_review.
- If you cannot verify enough literature context, mark it as inconclusive_needs_literature_search.
- If an idea leaves the source article's core domain and keeps only a weak conceptual bridge, mark it as out_of_scope_for_source_inspired_project and do not clear it for target contract.
- If an idea changes the primary physical system of the source article, mark it as out_of_scope_for_source_inspired_project unless the source digest explicitly supports that transfer.
- Use promising_direction only when the idea is both plausible and not high-risk; otherwise prefer plausible_but_needs_review or inconclusive_needs_literature_search.
- Do not fabricate exact citations. Only name a paper, author, arXiv id, DOI, or journal if you are confident. Otherwise describe the likely overlap topic and set citationConfidence to low.
- For each idea, explicitly judge whether it is genuinely new relative to the source article or merely restates the source article's main project.
- For each idea, explicitly judge whether the domain bridge to the source article is strong enough for a source-inspired project.
- For each idea, explicitly judge whether its source contrast is concrete enough. If the contrast is vague or only says broader/improved/refined/extended, mark it as too_close_to_source.
- safeToContinueIdeaIds means safe for later research_target_contract exploration, not confirmed final novelty.
- Include ideas marked plausible_but_needs_review or promising_direction in safeToContinueIdeaIds unless there is a close direct duplicate, high overlap risk, high execution risk, or the idea merely restates the source article.
- Do not include high-risk ideas in safeToContinueIdeaIds unless the recommendation says they require explicit human selection before proceeding.

Required JSON keys:
- reportMarkdown: complete human-readable markdown for the Novelty Context Check PDF. This must be authored by the API; the local runner will only save and render it.
- noveltySummary
- autonomousMethod: object with keys assumedSearchScope, comparisonAxes, limitations
- ideaAssessments: array with keys ideaId, noveltyStatus, likelyOverlaps, citationConfidence, whatIsNewRelativeToSource, whyNotMerelyRestatingSource, sourceContrastAssessment, differenceAxisAssessment, domainBridgeAssessment, recommendedSearchChannels, recommendedQueries, riskLevel, recommendation, safeForTargetContract
- safeToContinueIdeaIds
- requiredHumanChecks
- stopAfterThisStage: true

Source digest:
{json.dumps(digest, ensure_ascii=False, indent=2)}

Early literature survey:
{json.dumps(literature, ensure_ascii=False, indent=2)}

Idea cards:
{json.dumps(ideas, ensure_ascii=False, indent=2)}
"""
        parsed, raw = self.novelty_client.chat_json(
            system="You are a cautious physics novelty-context reviewer. Return valid JSON only.",
            prompt=prompt,
            temperature=0.1,
            max_tokens=4500,
            json_mode=True,
        )
        parsed["stopAfterThisStage"] = True
        parsed["noveltyCheckMode"] = method_payload["mode"]
        assessment_by_id = {
            str(item.get("ideaId")): item
            for item in parsed.get("ideaAssessments", [])
        }
        blocked_by_risk = [
            str(item.get("ideaId"))
            for item in parsed.get("ideaAssessments", [])
            if str(item.get("riskLevel", "")).strip().lower() == "high"
        ]
        for item in parsed.get("ideaAssessments", []):
            risk = str(item.get("riskLevel", "")).strip().lower()
            status = str(item.get("noveltyStatus", "")).strip()
            bridge = str(item.get("domainBridgeAssessment", "")).strip().lower()
            difference = str(item.get("differenceAxisAssessment", "")).strip().lower()
            contrast = str(item.get("sourceContrastAssessment", "")).strip().lower()
            disallowed = (
                risk == "high"
                or status in {"out_of_scope_for_source_inspired_project", "too_close_to_source"}
                or "weak" in bridge
                or "moderate" in bridge
                or "generic" in difference
                or "too close" in difference
                or "vague" in contrast
                or "too close" in contrast
                or "generic" in contrast
            )
            if disallowed:
                item["safeForTargetContract"] = False
            item["recommendation"] = humanize_recommendation(
                item.get("recommendation", ""),
                risk=risk,
                safe=item.get("safeForTargetContract"),
            )
        filtered_safe_ids = []
        for idea_id in parsed.get("safeToContinueIdeaIds", []):
            item = assessment_by_id.get(str(idea_id), {})
            risk = str(item.get("riskLevel", "")).strip().lower()
            status = str(item.get("noveltyStatus", "")).strip()
            bridge = str(item.get("domainBridgeAssessment", "")).strip().lower()
            difference = str(item.get("differenceAxisAssessment", "")).strip().lower()
            contrast = str(item.get("sourceContrastAssessment", "")).strip().lower()
            if risk == "high":
                continue
            if status in {"out_of_scope_for_source_inspired_project", "too_close_to_source"} or "weak" in bridge or "moderate" in bridge or "generic" in difference or "too close" in difference or "vague" in contrast or "generic" in contrast or "too close" in contrast:
                continue
            if status in {"plausible_but_needs_review", "promising_direction"}:
                filtered_safe_ids.append(str(idea_id))
        if parsed.get("safeToContinueIdeaIds") is not None:
            parsed["safeToContinueIdeaIds"] = filtered_safe_ids
        if blocked_by_risk:
            parsed["blockedIdeaIdsDueToRisk"] = list(dict.fromkeys(blocked_by_risk))
        if not parsed.get("safeToContinueIdeaIds"):
            safe_ids = [
                str(item.get("ideaId"))
                for item in parsed.get("ideaAssessments", [])
                if (
                    item.get("safeForTargetContract") is True
                    or str(item.get("safeForTargetContract", "")).strip().lower() == "true"
                )
                and str(item.get("noveltyStatus", "")).strip() in {"plausible_but_needs_review", "promising_direction"}
                and str(item.get("riskLevel", "")).strip().lower() in {"low", "medium", ""}
                and "weak" not in str(item.get("domainBridgeAssessment", "")).strip().lower()
                and "moderate" not in str(item.get("domainBridgeAssessment", "")).strip().lower()
                and "generic" not in str(item.get("differenceAxisAssessment", "")).strip().lower()
                and "too close" not in str(item.get("differenceAxisAssessment", "")).strip().lower()
                and "vague" not in str(item.get("sourceContrastAssessment", "")).strip().lower()
                and "generic" not in str(item.get("sourceContrastAssessment", "")).strip().lower()
                and "too close" not in str(item.get("sourceContrastAssessment", "")).strip().lower()
            ]
            if safe_ids:
                parsed["safeToContinueIdeaIds"] = safe_ids
        if parsed.get("safeToContinueIdeaIds") and not parsed.get("safeToContinueMeaning"):
            parsed["safeToContinueMeaning"] = "Allowed for later research_target_contract exploration only; not final novelty confirmation."
        if not parsed.get("safeToContinueIdeaIds") and not parsed.get("safeToContinueMeaning"):
            parsed["safeToContinueMeaning"] = "No idea is cleared for the next stage by the autonomous novelty-context check; perform the recommended literature checks or regenerate ideas."
        json_path = stage_dir / "novelty_context_check.json"
        raw_path = stage_dir / "novelty_context_raw.txt"
        prompt_path = stage_dir / "novelty_context_prompt.txt"
        summary_path = stage_dir / "idea_confirmation.tex"
        write_text(prompt_path, prompt)
        write_text(raw_path, raw)
        write_json(json_path, parsed)
        idea_by_id = {str(idea.get("ideaId")): idea for idea in ideas}

        def idea_label(idea_id: Any) -> str:
            idea = idea_by_id.get(str(idea_id), {})
            idea_title = str(idea.get("title", "")).strip()
            return f"{idea_id} - {idea_title}" if idea_title else str(idea_id)

        report_markdown = str(parsed.get("reportMarkdown", "")).strip()
        write_text(summary_path, report_markdown or "# Novelty Context Check\n\nAPI did not provide reportMarkdown; PDF generation was skipped.")
        pdf_manifest = write_markdown_pdf(summary_path, "AutoPhysicist Novelty Context Check") if report_markdown else {"status": "skipped_missing_api_report_markdown"}
        pdf_manifest_path = summary_path.with_name(f"{summary_path.stem}_pdf_manifest.json")
        write_json(pdf_manifest_path, pdf_manifest)
        artifacts = [json_path, raw_path, prompt_path, method_path, summary_path, pdf_manifest_path]
        if pdf_manifest.get("status") == "compiled":
            artifacts.append(summary_path.with_suffix(".pdf"))
        self.state["noveltyContext"] = parsed
        status_summary = "Autonomous API novelty context checked; API-authored readable PDF generated." if report_markdown else "Autonomous API novelty context checked; PDF skipped because API reportMarkdown was missing."
        self.write_status("novelty_context_check", title, index, artifacts, status_summary)
        self.write_state("novelty_context_check")

    def research_target_contract(self, index: int, title: str) -> None:
        stage_dir = self.stage_dir("research_target_contract")
        ideas = self.state.get("ideas", [])
        digest = self.state.get("sourceDigest", {})
        literature = self.state.get("literatureSurvey", {})
        novelty = self.state.get("noveltyContext", {})
        safe_ids = {str(idea_id) for idea_id in novelty.get("safeToContinueIdeaIds", [])}
        safe_ideas = [idea for idea in ideas if str(idea.get("ideaId")) in safe_ids]

        if not safe_ideas:
            payload = {
                "status": "skipped",
                "reason": "No idea was cleared by Novelty Context Check.",
                "targetContracts": [],
                "nextStageReadiness": "blocked",
            }
            json_path = stage_dir / "research_target_contract.json"
            summary_path = stage_dir / "research_target_contract.tex"
            write_json(json_path, payload)
            write_text(summary_path, "# Research Target Contract\n\nNo idea was cleared for target-contract drafting.")
            pdf_manifest = {"status": "skipped_no_api_contract_markdown"}
            pdf_manifest_path = summary_path.with_name(f"{summary_path.stem}_pdf_manifest.json")
            write_json(pdf_manifest_path, pdf_manifest)
            artifacts = [json_path, summary_path, pdf_manifest_path]
            if pdf_manifest.get("status") == "compiled":
                artifacts.append(summary_path.with_suffix(".pdf"))
            self.state["researchTargetContract"] = payload
            self.write_status("research_target_contract", title, index, artifacts, "No cleared idea; target contract PDF skipped.")
            self.write_state("research_target_contract")
            return

        prompt = f"""
Return one JSON object only. Automatically select the best cleared physics idea and convert only that selected idea into one Research Target Contract plus a concrete mini research proposal.

Purpose:
- Turn loose ideas into executable research tasks.
- Automatically choose the single best idea for the next stage.
- Do not claim final novelty.
- Default target is a journal-grade physics project: define the strongest article-level physical result first, then let later evidence gates shrink the project if needed.
- Do not expand the project into a full new numerical framework unless the idea explicitly requires it and the burden is clearly labeled high; instead split large calculations into lightweight stages.
- Keep each contract concrete enough that the next stages can decide data, derivation, and calculation needs without downgrading prematurely.
- Prefer a physics result, prediction, reconstruction, regime comparison, mechanism test, or model-comparison claim over a note-only diagnostic.
- Prefer existing public/theoretical benchmark data over requiring new simulations or new experiments. If new data are required, mark the contract as needs_user_choice or blocked.
- The contract must say what will actually be compared, calculated, plotted, and decided in the next stages.
- If direct experimental validation is not possible, design a qualitative or phenomenological consistency check instead of claiming direct validation.
- Include three levels in the contract: full journal target, minimal publishable physics target, and shrink route if implementation fails.
- Prefer the primary recommendation with the best balance of novelty, tractability, data availability, and journal-grade physics value.
- Do not recommend a high-risk idea as the primary idea unless all lower-risk ideas are clearly unsuitable.
- Machine-learning ideas should not be recommended as primary by default unless the data contract is realistic and the risk is not high.
- Do not recommend an idea whose domain bridge to the source article is weak or remote.

Required JSON keys:
- reportMarkdown: complete human-readable markdown for the Research Target Contract PDF. This must be authored by the API; the local runner will only save and render it.
- contractSummary
- selectedIdeaId
- selectedIdeaTitle
- selectionRationale
- targetContract: one object for the selected idea only, with keys:
  - ideaId
  - contractId
  - researchQuestion
  - researchObjective
  - workingHypothesis
  - targetSystem
  - mainDeliverable
  - minimumViableStudy
  - dataComparisonType: direct_experimental_comparison | theory_benchmark_comparison | phenomenological_proxy_comparison | no_external_data_initial_diagnostic
  - evidenceReadiness: concrete_sources_named | deferred_to_data_need_check
  - evidenceDeferralReason
  - observableSet
  - inputSet
  - comparisonTargets
  - candidateExperimentalDatasets
  - candidateTheoryBenchmarks
  - dataAvailabilityCaveat
  - analysisPlan
  - dataAcquisitionPlan
  - comparisonProtocol
  - expectedFiguresOrTables
  - scopeBoundary
  - primaryClaim
  - allowedClaims
  - forbiddenClaims
  - minimalEvidencePlan
  - likelyDataNeeds
  - derivationNeeds
  - calculationNeeds
  - manuscriptAngle
  - successCriteria
  - decisionCriteria
  - fallbackPlan
  - stopConditions
  - repairRoutes
  - nextStageReadiness: ready_after_user_confirmation | needs_user_choice | blocked
- humanDecisionNeeded

Rules:
- Every primaryClaim must be provisional, falsifiable, and reviewable by later evidence.
- Select exactly one idea. Do not output contracts for unselected ideas.
- analysisPlan must contain 3-6 concrete ordered steps.
- expectedFiguresOrTables must name concrete figures or tables the manuscript could contain.
- dataComparisonType must say whether the minimum viable study uses direct experimental comparison, theory benchmark comparison, phenomenological proxy comparison, or only an internal diagnostic.
- evidenceReadiness must be concrete_sources_named only when the contract names real, concrete candidate sources rather than placeholders. Otherwise use deferred_to_data_need_check.
- Do not invent numbered placeholders such as dataset 1, data set 2, benchmark 1, source 1, or table 1. If concrete sources are unknown, leave comparisonTargets, candidateExperimentalDatasets, and candidateTheoryBenchmarks empty and defer them to Data-Need Check.
- dataAvailabilityCaveat must state what is known, what is only a candidate to verify, and what the next data-need check must confirm before the project can claim comparability.
- comparisonTargets must be an array of 2-5 concrete strings. Each string should name the comparison kind, candidate dataset or benchmark, observable family, and role in the study.
- Do not write comparisonTargets as only "experimental data", "theoretical data", "available data", "dataset 1", "data set 1", "dataset 2", "data set 2", "calibration dataset", "validation dataset", or other placeholder labels.
- For theory-benchmark comparison, comparisonTargets should repeat the concrete candidateTheoryBenchmarks rather than using a generic phrase such as "benchmark data".
- comparisonProtocol must state how model output and external benchmark/data will be placed on comparable footing.
- dataAcquisitionPlan must name the specific candidate sources, collaborations, repositories, benchmark tables, or search targets to seek first, not merely say "collect data", "search for data", or "obtain datasets".
- When exact dataset provenance is not yet verified, use "candidate to verify" wording with named candidates rather than placeholders.
- observableSet must list concrete comparable quantities, not broad topics. Rewrite broad systems or phenomena as measurable, computable, or inferable quantities.
- If the idea mentions experimental validation, candidateExperimentalDatasets must name concrete candidate experiments, collaborations, facilities, releases, measurement programs, or observable families.
- candidateExperimentalDatasets must be empty or "not_applicable" when the minimum viable study does not require direct experimental measurements.
- Do not put theory calculations, simulation outputs, fitted model parameters, derived curves, or reference benchmark tables under candidateExperimentalDatasets. Those belong under candidateTheoryBenchmarks or phenomenological proxy benchmarks.
- If the model output is not directly experimental, candidateTheoryBenchmarks must name concrete bridge benchmarks, reference calculations, fitted quantities, tabulated results, or published proxy extractions. Where possible, include named candidate sources, collaborations, repositories, or releases.
- dataAcquisitionPlan must say exactly which datasets, repositories, releases, benchmark tables, or source papers should be searched first. Avoid vague phrases like "experimental data" or "public benchmark data".
- Do not require a fixed number of external datasets unless concrete candidate sources are named. Use "one or more confirmed sources" or defer the count to Data-Need Check.
- expectedFiguresOrTables should not mention placeholder datasets or numbered sources. If external comparison sources are not concrete yet, leave expectedFiguresOrTables empty or describe only source-independent diagnostic outputs.
- If external experimental data are only indirectly related to the model output, comparisonProtocol must define a qualitative consistency check or proxy comparison rather than direct validation.
- If the project depends on theory or numerical benchmark data in a regime where public data may be sparse, approximate, or indirect, the caveat must say so clearly and the contract should remain a diagnostic rather than a validation claim.
- If model outputs are derived or latent quantities but the proposed evidence is directly measured data, use phenomenological_proxy_comparison unless the observables are measured in the same form. Name the proxy bridge and its assumptions.
- Phrase primaryClaim as a bounded working claim, such as "This project tests whether..." or "This project evaluates whether...".
- Do not phrase primaryClaim as an already established result, such as "the model improves", "the model accurately predicts", or "the extension provides a more accurate description".
- allowedClaims must also be provisional or descriptive. Avoid claims such as "the model provides more accurate predictions" unless framed as "the project can report whether...".
- Use wording such as "The project can report the outcome of testing whether..." for allowedClaims when evidence is not yet available.
- successCriteria must be checkable without assuming success.
- successCriteria should allow a negative or null result to still be publishable as a bounded diagnostic or consistency check.
- nextStageReadiness should be ready_after_user_confirmation, not ready, when the contract is technically ready but still needs the user's go-ahead.
- forbiddenClaims should explicitly include overclaims such as confirmed discovery, first-ever result, complete description, or universal validity unless later evidence can support them.
- humanDecisionNeeded should be true because the user should decide whether to proceed beyond this selected target contract.
- repairRoutes may point back to idea_generation, novelty_context_check, data_need_check, derivation_plan, or calculation_need_check.
- If several ideas are safe, select the one with the best balance of novelty, tractability, data availability, and journal-grade physics value.

Source digest:
{json.dumps(digest, ensure_ascii=False, indent=2)}

Early literature survey:
{json.dumps(literature, ensure_ascii=False, indent=2)}

Cleared idea cards:
{json.dumps(safe_ideas, ensure_ascii=False, indent=2)}

Novelty context:
{json.dumps(novelty, ensure_ascii=False, indent=2)}
"""
        parsed, raw = self.client.chat_json(
            system="You are AutoPhysicist's research-target-contract agent. Return valid JSON only.",
            prompt=prompt,
            temperature=0.15,
            max_tokens=5500,
            json_mode=not self.client.model.lower().startswith("kimi-k2"),
        )
        if not parsed.get("selectedIdeaId") and parsed.get("recommendedPrimaryIdeaId"):
            parsed["selectedIdeaId"] = parsed.get("recommendedPrimaryIdeaId")
        if not parsed.get("selectedIdeaId") and parsed.get("targetContract"):
            parsed["selectedIdeaId"] = parsed["targetContract"].get("ideaId")
        if not parsed.get("selectedIdeaId") and safe_ideas:
            parsed["selectedIdeaId"] = safe_ideas[0].get("ideaId")
        selected_idea_id = str(parsed.get("selectedIdeaId", ""))
        selected_idea = next((idea for idea in safe_ideas if str(idea.get("ideaId")) == selected_idea_id), None)
        if selected_idea and not parsed.get("selectedIdeaTitle"):
            parsed["selectedIdeaTitle"] = selected_idea.get("title", "")
        target_contract = parsed.get("targetContract")
        if not target_contract and parsed.get("targetContracts"):
            matching_contract = next(
                (
                    contract
                    for contract in parsed.get("targetContracts", [])
                    if str(contract.get("ideaId")) == selected_idea_id
                ),
                parsed.get("targetContracts", [None])[0],
            )
            parsed["targetContract"] = matching_contract
        if parsed.get("targetContract"):
            parsed["targetContracts"] = [parsed["targetContract"]]
        if parsed.get("targetContract"):
            readiness = str(parsed["targetContract"].get("nextStageReadiness", "")).strip().lower()
            if readiness == "ready":
                parsed["targetContract"]["nextStageReadiness"] = "ready_after_user_confirmation"
        if parsed.get("targetContract"):
            normalize_data_comparison_fields(parsed["targetContract"])
            parsed["targetContracts"] = [parsed["targetContract"]]
        parsed["humanDecisionNeeded"] = True
        if not parsed.get("humanDecisionReason"):
            parsed["humanDecisionReason"] = "The workflow has reached a target-contract decision point; the user should choose whether to proceed to claim-evidence and data checks."
        json_path = stage_dir / "research_target_contract.json"
        raw_path = stage_dir / "research_target_contract_raw.txt"
        prompt_path = stage_dir / "research_target_contract_prompt.txt"
        summary_path = stage_dir / "research_target_contract.tex"
        write_text(prompt_path, prompt)
        write_text(raw_path, raw)
        write_json(json_path, parsed)
        idea_by_id = {str(idea.get("ideaId")): idea for idea in safe_ideas}

        def idea_label(idea_id: Any) -> str:
            idea = idea_by_id.get(str(idea_id), {})
            idea_title = str(idea.get("title", "")).strip()
            return f"{idea_id} - {idea_title}" if idea_title else str(idea_id)

        report_markdown = str(parsed.get("reportMarkdown", "")).strip()
        write_text(summary_path, report_markdown or "# Research Target Contract\n\nAPI did not provide reportMarkdown; PDF generation was skipped.")
        pdf_manifest = write_markdown_pdf(summary_path, "AutoPhysicist Research Target Contract") if report_markdown else {"status": "skipped_missing_api_report_markdown"}
        pdf_manifest_path = summary_path.with_name(f"{summary_path.stem}_pdf_manifest.json")
        write_json(pdf_manifest_path, pdf_manifest)
        artifacts = [json_path, raw_path, prompt_path, summary_path, pdf_manifest_path]
        if pdf_manifest.get("status") == "compiled":
            artifacts.append(summary_path.with_suffix(".pdf"))

        self.state["researchTargetContract"] = parsed
        status_summary = "Research target contract generated with API-authored readable PDF." if report_markdown else "Research target contract JSON generated; PDF skipped because API reportMarkdown was missing."
        self.write_status("research_target_contract", title, index, artifacts, status_summary)
        self.write_state("research_target_contract")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run AutoPhysicist early API flow up to research target contract.")
    parser.add_argument("--source-file", required=True, help="Local source file, usually TeX.")
    parser.add_argument("--run-id", default=None)
    parser.add_argument("--model", default=os.environ.get("APV2_EARLY_API_MODEL", "kimi-k2.6"))
    parser.add_argument("--novelty-model", default=os.environ.get("APV2_EARLY_NOVELTY_MODEL", "moonshot-v1-32k"))
    parser.add_argument("--base-url", default=os.environ.get("APV2_EARLY_API_BASE_URL", "https://api.moonshot.cn/v1"))
    parser.add_argument("--api-key-env", default=os.environ.get("APV2_EARLY_API_KEY_ENV", "KIMI_API_KEY"))
    args = parser.parse_args()

    client = KimiClient(model=args.model, base_url=args.base_url, api_key_env=args.api_key_env)
    novelty_client = KimiClient(model=args.novelty_model, base_url=args.base_url, api_key_env=args.api_key_env)
    run = EarlyApiRun(source=Path(args.source_file), run_id=args.run_id, client=client, novelty_client=novelty_client)
    run_dir = run.run()
    print(str(run_dir))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
