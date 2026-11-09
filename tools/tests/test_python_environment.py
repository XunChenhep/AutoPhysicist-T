from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("baseline_bootstrap", ROOT / "tools/bootstrap_python_environment.py")
bootstrap = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bootstrap)


class EnvironmentContractTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="autophysicist-python-contract-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        for name in ["environment-contract.json", "requirements.txt", "requirements-lock-win64-py314.txt"]:
            shutil.copyfile(ROOT / name, self.root / name)
        self.contract, self.locked, self.fingerprint = bootstrap.load_contract(self.root)
        profile = self.contract["python"]
        self.observed = {key: profile[key] for key in ["implementation", "version", "platform", "bits"]}
        self.observed.update({"machine": "AMD64", "isVirtualEnvironment": True, "prefix": str(self.root / ".venv"),
                              "packages": [{"name": name, "version": version} for name, version in self.locked.items()]})

    def pretend_executable(self):
        executable = bootstrap.virtual_python(self.root)
        executable.parent.mkdir(parents=True)
        executable.write_text("Synthetic file only. Never executed.", encoding="utf-8")
        return executable

    def test_exact_full_lock_and_portable_identity(self):
        self.assertEqual(len(self.locked), 28)
        self.assertEqual(self.contract["python"]["version"], "3.14.5")
        self.assertEqual(self.contract["python"]["platform"], "win32")
        for name in ["environment-contract.json", "requirements.txt", "requirements-lock-win64-py314.txt"]:
            text = (self.root / name).read_text(encoding="utf-8")
            (self.root / name).write_bytes(text.replace("\n", "\r\n").encode("utf-8"))
        self.assertEqual(bootstrap.load_contract(self.root)[2], self.fingerprint)
        self.assertNotIn(str(ROOT), json.dumps(self.contract))

    def test_floating_urls_duplicates_and_unknown_includes_are_rejected(self):
        for text in ["numpy>=1.26", "numpy", "pkg @ https://example.invalid/wheel", "-r elsewhere.txt", "numpy==1\nNumPy==1"]:
            with self.assertRaises(RuntimeError):
                bootstrap.requirement_records(text)

    def test_lock_drift_or_traversal_is_rejected_before_any_process(self):
        with patch.object(bootstrap.subprocess, "run", side_effect=AssertionError("No process allowed")):
            (self.root / "requirements-lock-win64-py314.txt").write_text("numpy==1\n", encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "complete distribution lock"):
                bootstrap.load_contract(self.root)
            contract = self.contract
            contract["python"]["lockFile"] = "../requirements.txt"
            (self.root / "environment-contract.json").write_text(json.dumps(contract), encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "in-project"):
                bootstrap.load_contract(self.root)

    def test_missing_default_check_creates_nothing_and_never_installs(self):
        before = sorted(item.name for item in self.root.iterdir())
        with patch.object(bootstrap.subprocess, "run", side_effect=AssertionError("No probe or install")):
            result = bootstrap.check_environment(self.root)
        self.assertFalse(result["ready"])
        self.assertTrue(result["readOnly"])
        self.assertEqual(sorted(item.name for item in self.root.iterdir()), before)

    def test_existing_matching_environment_only_probes_and_pip_checks(self):
        executable = self.pretend_executable()
        success = subprocess.CompletedProcess([], 0, "No broken requirements found.", "")
        with patch.object(bootstrap, "inspect_interpreter", return_value=self.observed) as inspect, patch.object(bootstrap.subprocess, "run", return_value=success) as run:
            result = bootstrap.install_new_environment(self.root)
        self.assertTrue(result["ready"])
        self.assertTrue(result["readOnly"], "Even explicit install leaves a matching existing environment unchanged")
        inspect.assert_called_once_with(executable)
        self.assertEqual(run.call_count, 1)
        self.assertEqual(run.call_args.args[0], [str(executable), "-I", "-B", "-m", "pip", "--isolated", "check"])
        self.assertFalse((self.root / ".venv/.autophysicist-environment.sha256").exists())

    def test_existing_mismatch_and_program_extras_are_preserved_not_silently_fixed(self):
        self.pretend_executable()
        self.observed["packages"].append({"name": "api-specific-package", "version": "1.2.3"})
        before = list((self.root / ".venv").rglob("*"))
        with patch.object(bootstrap, "inspect_interpreter", return_value=self.observed), patch.object(bootstrap.subprocess, "run", side_effect=AssertionError("No install or deletion")):
            with self.assertRaisesRegex(RuntimeError, "was not changed"):
                bootstrap.install_new_environment(self.root)
        self.assertEqual(list((self.root / ".venv").rglob("*")), before)

    def test_interpreter_platform_patch_architecture_and_system_scope_are_explicit(self):
        for field, value in [("version", "3.14.6"), ("version", "3.13.5"), ("platform", "linux"), ("machine", "ARM64"), ("bits", 32), ("implementation", "PyPy"), ("isVirtualEnvironment", False)]:
            self.assertTrue(bootstrap.profile_issues(self.contract["python"], {**self.observed, field: value}, True))
        with patch.object(bootstrap, "inspect_interpreter", return_value={**self.observed, "version": "3.13.0"}), patch.object(bootstrap.subprocess, "run", side_effect=AssertionError("No venv or install")):
            with self.assertRaisesRegex(RuntimeError, "no environment was created"):
                bootstrap.install_new_environment(self.root)
        self.assertFalse((self.root / ".venv").exists())

    def test_new_explicit_install_only_targets_its_new_venv_full_binary_lock(self):
        subprocesses = []
        def fake_run(args, **kwargs):
            subprocesses.append((args, kwargs))
            if "venv" in args:
                executable = bootstrap.virtual_python(self.root)
                executable.parent.mkdir(parents=True)
                executable.write_text("Never executed", encoding="utf-8")
            return subprocess.CompletedProcess(args, 0, "", "")
        with patch.object(bootstrap, "inspect_interpreter", return_value=self.observed), patch.object(bootstrap.subprocess, "run", side_effect=fake_run):
            result = bootstrap.install_new_environment(self.root)
        self.assertTrue(result["ready"])
        self.assertFalse(result["readOnly"])
        self.assertEqual(len(subprocesses), 3)
        install = subprocesses[1][0]
        self.assertEqual(install[0], str(bootstrap.virtual_python(self.root)))
        for flag in ["--isolated", "--no-input", "--no-deps", "--only-binary=:all:"]:
            self.assertIn(flag, install)
        self.assertEqual(install[-2:], ["-r", str(self.root / self.contract["python"]["lockFile"])])
        self.assertNotIn("--user", install)
        self.assertEqual(install[install.index("--prefix") + 1], str(self.root / ".venv"))
        self.assertEqual((self.root / ".venv/.autophysicist-environment.sha256").read_text().strip(), self.fingerprint)

    def test_partial_new_install_failure_is_retained_without_reset_or_stamp(self):
        with patch.object(bootstrap, "inspect_interpreter", return_value=self.observed), patch.object(bootstrap.subprocess, "run", side_effect=subprocess.CalledProcessError(1, ["synthetic-venv"])):
            with self.assertRaises(subprocess.CalledProcessError):
                bootstrap.install_new_environment(self.root)
        self.assertTrue((self.root / ".venv").is_dir())
        self.assertFalse((self.root / ".venv/.autophysicist-environment.sha256").exists())

    def test_cli_default_is_check_only_and_never_calls_installer(self):
        with patch.object(bootstrap, "PROJECT_ROOT", self.root), patch.object(bootstrap, "install_new_environment", side_effect=AssertionError("No implicit installation")), contextlib.redirect_stdout(io.StringIO()) as output:
            self.assertEqual(bootstrap.main(["--json"]), 1)
        self.assertTrue(json.loads(output.getvalue())["readOnly"])

    def test_wrong_actual_installation_prefix_is_refused_before_pip_install(self):
        self.pretend_executable()
        with patch.object(bootstrap, "inspect_interpreter", return_value={**self.observed, "prefix": sys.base_prefix}), patch.object(bootstrap.subprocess, "run", side_effect=AssertionError("No system install")):
            with self.assertRaisesRegex(RuntimeError, "actual installation prefix"):
                bootstrap.install_new_environment(self.root)


if __name__ == "__main__":
    unittest.main()
