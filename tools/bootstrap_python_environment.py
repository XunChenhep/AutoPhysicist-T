from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
CONTRACT_NAME = "environment-contract.json"
PROBE = """
import importlib.metadata as metadata
import json, platform, struct, sys
print(json.dumps({"implementation": platform.python_implementation(), "version": platform.python_version(),
 "platform": sys.platform, "machine": platform.machine(), "bits": struct.calcsize("P") * 8,
 "isVirtualEnvironment": sys.prefix != sys.base_prefix, "prefix": sys.prefix,
 "packages": [{"name": item.metadata["Name"], "version": item.version} for item in metadata.distributions()]}))
"""


def canonical_name(value: str) -> str:
    return re.sub(r"[-_.]+", "-", value).lower()


def requirement_records(text: str, included_lock: str | None = None) -> dict[str, str]:
    records: dict[str, str] = {}
    includes = 0
    for raw_line in text.splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line:
            continue
        if included_lock and line == f"-r {included_lock}":
            includes += 1
            continue
        match = re.fullmatch(r"([A-Za-z0-9_.-]+)==([A-Za-z0-9_.+-]+)", line)
        if not match:
            raise RuntimeError("Only exact package==version pins and the declared lock include are supported.")
        name = canonical_name(match.group(1))
        if name in records:
            raise RuntimeError(f"Duplicate pinned distribution: {name}")
        records[name] = match.group(2)
    if not records or (included_lock and includes != 1):
        raise RuntimeError("Requirements must contain exact pins and exactly one declared full-lock include.")
    return records


def load_contract(root: Path) -> tuple[dict, dict[str, str], str]:
    contract = json.loads((root / CONTRACT_NAME).read_text(encoding="utf-8-sig"))
    if contract.get("schemaVersion") != "autophysicist-environment-contract-v1":
        raise RuntimeError("Unsupported environment contract schema.")
    profile = contract["python"]
    for field in ["requirementsFile", "lockFile"]:
        if not re.fullmatch(r"requirements(?:-[A-Za-z0-9-]+)?\.txt", profile[field]):
            raise RuntimeError("The environment contract must name an in-project requirements file.")
    if profile["virtualEnvironment"] != ".venv" or profile["installation"] != "explicit-new-project-virtual-environment-only":
        raise RuntimeError("Only the explicitly created project .venv may be installed.")
    if profile["implementation"] != "CPython" or not re.fullmatch(r"\d+\.\d+\.\d+", profile["version"]):
        raise RuntimeError("The baseline requires an exact CPython patch version.")
    direct_text = (root / profile["requirementsFile"]).read_text(encoding="utf-8-sig")
    lock_text = (root / profile["lockFile"]).read_text(encoding="utf-8-sig")
    direct = requirement_records(direct_text, profile["lockFile"])
    locked = requirement_records(lock_text)
    if set(direct) != {canonical_name(name) for name in profile["baselinePackages"]}:
        raise RuntimeError("Baseline intent and manifest distribution names differ.")
    if len(locked) != profile["lockedDistributionCount"] or any(locked.get(name) != version for name, version in direct.items()):
        raise RuntimeError("The complete distribution lock does not match the declared baseline.")
    payload = json.dumps({"contract": contract, "direct": direct, "lock": locked}, sort_keys=True, separators=(",", ":"))
    return contract, locked, hashlib.sha256(payload.encode("utf-8")).hexdigest()


def inspect_interpreter(executable: Path) -> dict:
    completed = subprocess.run([str(executable), "-I", "-B", "-c", PROBE], check=True, capture_output=True, text=True, timeout=30)
    return json.loads(completed.stdout)


def profile_issues(profile: dict, observed: dict, require_venv: bool) -> list[str]:
    issues = []
    for field in ["implementation", "version", "platform", "bits"]:
        if observed.get(field) != profile[field]:
            issues.append(f"{field}: expected {profile[field]}, observed {observed.get(field)}")
    if str(observed.get("machine", "")).lower() not in {value.lower() for value in profile["machineAliases"]}:
        issues.append("CPU architecture is outside the supported environment profile")
    if require_venv and observed.get("isVirtualEnvironment") is not True:
        issues.append("The selected Python is not an isolated virtual environment")
    return issues


def inventory_issues(locked: dict[str, str], observed: dict) -> list[str]:
    installed: dict[str, str] = {}
    issues = []
    for package in observed.get("packages", []):
        name = canonical_name(package["name"])
        if name in installed:
            issues.append(f"Duplicate installed distribution metadata: {name}")
        installed[name] = package["version"]
    for name, version in locked.items():
        if installed.get(name) != version:
            issues.append(f"{name}: expected {version}, observed {installed.get(name, 'missing')}")
    for name in sorted(set(installed) - set(locked)):
        issues.append(f"Additional distribution outside the baseline lock: {name}; preserve it in a separately configured program environment")
    return issues


def virtual_python(root: Path) -> Path:
    return root / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def project_environment_issues(root: Path, observed: dict) -> list[str]:
    directory = root / ".venv"
    executable = virtual_python(root)
    if directory.is_symlink() or getattr(directory, "is_junction", lambda: False)():
        return ["Project .venv is a symbolic link or junction; no installation or automatic retargeting is allowed"]
    if not executable.resolve().is_relative_to(directory.resolve()):
        return ["The project interpreter resolves outside the project .venv"]
    if not observed.get("prefix") or Path(observed["prefix"]).resolve() != directory.resolve():
        return ["The interpreter's actual installation prefix is not this project .venv"]
    return []


def check_environment(root: Path) -> dict:
    contract, locked, fingerprint = load_contract(root)
    executable = virtual_python(root)
    result = {"schemaVersion": "autophysicist-python-environment-check-v1", "contractId": contract["id"],
              "contractSha256": fingerprint, "ready": False, "readOnly": True, "issues": [],
              "programDependenciesValidated": False, "wheelHashesValidated": False}
    if not executable.is_file():
        result["issues"] = ["Project .venv is missing. With the supported Python selected, explicitly run tools/bootstrap_python_environment.py --install."]
        return result
    observed = inspect_interpreter(executable)
    issues = profile_issues(contract["python"], observed, True) + project_environment_issues(root, observed) + inventory_issues(locked, observed)
    if not issues:
        check = subprocess.run([str(executable), "-I", "-B", "-m", "pip", "--isolated", "check"], capture_output=True, text=True, timeout=60)
        if check.returncode:
            issues.append(f"pip dependency consistency check failed: {check.stdout.strip()} {check.stderr.strip()}")
    result.update({"ready": not issues, "issues": issues, "observedPython": {key: observed[key] for key in ["implementation", "version", "platform", "machine", "bits"]},
                   "lockedDistributionCount": len(locked)})
    return result


def install_new_environment(root: Path) -> dict:
    contract, locked, fingerprint = load_contract(root)
    directory = root / ".venv"
    # Existing environments may belong to a paused program. Never remove, upgrade, downgrade or stamp them.
    if directory.exists() or directory.is_symlink():
        result = check_environment(root)
        if not result["ready"]:
            raise RuntimeError("Existing .venv does not match the frozen baseline and was not changed. Safely pause, preserve it, and explicitly choose a separate clean checkout/environment. " + "; ".join(result["issues"]))
        return result
    issues = profile_issues(contract["python"], inspect_interpreter(Path(sys.executable)), False)
    if issues:
        raise RuntimeError("The selected interpreter cannot create this supported baseline; no environment was created. " + "; ".join(issues))
    # Exclusive creation prevents a concurrent bootstrap from selecting an existing environment for installation.
    directory.mkdir()
    subprocess.run([sys.executable, "-I", "-B", "-m", "venv", str(directory)], check=True, timeout=180)
    executable = virtual_python(root)
    observed = inspect_interpreter(executable)
    if profile_issues(contract["python"], observed, True) or project_environment_issues(root, observed):
        raise RuntimeError("The newly created interpreter failed its identity check; no package installation was attempted.")
    subprocess.run([str(executable), "-I", "-B", "-m", "pip", "--isolated", "install", "--disable-pip-version-check",
                    "--no-input", "--no-deps", "--only-binary=:all:", "--prefix", str(directory), "--index-url", "https://pypi.org/simple",
                    "-r", str(root / contract["python"]["lockFile"])], check=True, timeout=1800)
    result = check_environment(root)
    if not result["ready"]:
        raise RuntimeError("New isolated environment failed exact verification and was retained for inspection: " + "; ".join(result["issues"]))
    (directory / ".autophysicist-environment.sha256").write_text(fingerprint + "\n", encoding="ascii")
    return {**result, "readOnly": False, "created": True, "lockedDistributionCount": len(locked)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate the exact project Python baseline; no system installation, deletion, or generated-program execution.")
    parser.add_argument("--install", action="store_true", help="Explicitly create and install a missing project .venv only; existing mismatches are preserved and refused.")
    parser.add_argument("--json", action="store_true", help="Emit the passive inspection or explicit installation result as JSON.")
    parser.add_argument("--check", action="store_true", help="Read-only validation (the default).")
    args = parser.parse_args(argv)
    if args.check and args.install:
        parser.error("--check and --install are mutually exclusive")
    try:
        result = install_new_environment(PROJECT_ROOT) if args.install else check_environment(PROJECT_ROOT)
    except (RuntimeError, OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        result = {"ready": False, "readOnly": not args.install, "issues": [str(error)]}
    if args.json:
        print(json.dumps(result))
    elif result["ready"]:
        print("Exact project Python baseline is ready; API-authored program dependencies and scientific correctness are not validated.")
    else:
        print("Python baseline is not ready. Existing environments were not removed or silently changed.", file=sys.stderr)
        for issue in result["issues"]:
            print(f"  - {issue}", file=sys.stderr)
    return 0 if result["ready"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
