"""Security Doctor checks must never certify a posture they could not evaluate.

Two checks used to swallow every failure and then add an unconditional PASS:
``check_ssrf_posture`` (``ssrf_posture``) and ``check_state_dir_permissions``
(``state_dir_check``). The PASS appeared even when nothing was read, and even next
to a FAIL or WARN of the same check, so the report contradicted itself.
"""

from __future__ import annotations

import builtins
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from services import security_doctor_runtime_checks as runtime_checks
from services.security_doctor import (
    SecurityReport,
    check_ssrf_posture,
    check_state_dir_permissions,
)

LEAK = "SECRET-LEAK-MARKER-7f3a"
CALLBACK_ENV_KEYS = (
    "OPENCLAW_CALLBACK_ALLOW_HOSTS",
    "MOLTBOT_CALLBACK_ALLOW_HOSTS",
    "OPENCLAW_CALLBACK_ALLOWLIST",
    "MOLTBOT_CALLBACK_ALLOWLIST",
)


def _severities(report: SecurityReport, name: str) -> list[str]:
    return [check.severity for check in report.checks if check.name == name]


def _messages(report: SecurityReport, name: str) -> list[str]:
    return [check.message for check in report.checks if check.name == name]


def _everything(report: SecurityReport) -> str:
    """Every text field of every result, to prove no exception text is reported."""
    parts = []
    for check in report.checks:
        parts.extend(
            (
                check.name,
                check.message,
                check.detail,
                check.remediation,
                check.category,
            )
        )
    return "\n".join(parts)


class SsrfPostureAvailabilityTest(unittest.TestCase):
    def setUp(self):
        env_patch = patch.dict(os.environ)
        env_patch.start()
        self.addCleanup(env_patch.stop)
        for key in CALLBACK_ENV_KEYS:
            os.environ.pop(key, None)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.state_dir = temp.name

    def _run(self, config_text=None, resolve_error=None, open_error=None):
        if config_text is not None:
            Path(self.state_dir, "config.json").write_text(
                config_text, encoding="utf-8"
            )
        if resolve_error is not None:
            resolver = patch(
                "services.state_dir.get_state_dir", side_effect=resolve_error
            )
        else:
            resolver = patch(
                "services.state_dir.get_state_dir", return_value=self.state_dir
            )
        real_open = builtins.open

        def guarded_open(file, *args, **kwargs):
            if open_error is not None and str(file).endswith("config.json"):
                raise open_error
            return real_open(file, *args, **kwargs)

        with resolver, patch.object(builtins, "open", guarded_open):
            report = SecurityReport()
            check_ssrf_posture(report)
        return report

    def _assert_unable(self, report):
        self.assertEqual(_severities(report, "ssrf_posture"), ["warn"])
        message = _messages(report, "ssrf_posture")[0]
        self.assertIn("unable to evaluate", message.lower())
        self.assertNotIn(LEAK, _everything(report))

    def test_unresolvable_state_dir_is_reported_not_certified(self):
        self._assert_unable(self._run(resolve_error=RuntimeError(LEAK)))

    def test_unparseable_config_is_reported_not_certified(self):
        self._assert_unable(self._run(config_text="{ not json " + LEAK))

    def test_config_that_is_not_an_object_is_reported_not_certified(self):
        self._assert_unable(self._run(config_text="[1, 2, 3]"))

    def test_unreadable_config_is_reported_not_certified(self):
        self._assert_unable(self._run(config_text="{}", open_error=OSError(LEAK)))

    def test_absent_config_is_clean(self):
        report = self._run()
        self.assertEqual(_severities(report, "ssrf_posture"), ["pass"])

    def test_public_base_url_is_clean(self):
        report = self._run(
            config_text=json.dumps({"base_url": "https://api.example.com/v1"})
        )
        self.assertEqual(_severities(report, "ssrf_posture"), ["pass"])
        self.assertEqual(_severities(report, "base_url_private_ip"), [])

    def test_private_base_url_warns_and_no_pass_accompanies_it(self):
        report = self._run(
            config_text=json.dumps({"base_url": "http://192.168.1.10:8080/v1"})
        )
        self.assertEqual(_severities(report, "base_url_private_ip"), ["warn"])
        self.assertEqual(_severities(report, "ssrf_posture"), [])

    def test_wildcard_callback_fails_and_no_pass_accompanies_it(self):
        os.environ["OPENCLAW_CALLBACK_ALLOW_HOSTS"] = "*.example.com"
        report = self._run()
        self.assertEqual(_severities(report, "callback_wildcard"), ["fail"])
        self.assertEqual(_severities(report, "ssrf_posture"), [])


class StateDirCheckAvailabilityTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.state_dir = temp.name
        self.dir_key = str(Path(self.state_dir))
        self.secrets_key = str(Path(self.state_dir) / "secrets.json")

    def _run(self, system="Linux", dir_mode=stat.S_IFDIR | 0o700, secrets=None):
        """Run the check with mocked stat results; only the check's own str calls.

        pathlib calls ``os.stat`` with a Path object, so matching on ``str`` keys
        leaves existence checks on the real file system.
        """
        real_stat = os.stat
        planned = {self.dir_key: dir_mode}
        if secrets is not None:
            Path(self.secrets_key).write_text("{}", encoding="utf-8")
            planned[self.secrets_key] = secrets

        def fake_stat(path, *args, **kwargs):
            if isinstance(path, str) and path in planned:
                value = planned[path]
                if isinstance(value, BaseException):
                    raise value
                return SimpleNamespace(st_mode=value)
            return real_stat(path, *args, **kwargs)

        with (
            patch("services.state_dir.get_state_dir", return_value=self.state_dir),
            patch.object(runtime_checks.platform, "system", return_value=system),
            patch.object(runtime_checks.os, "stat", fake_stat),
        ):
            report = SecurityReport()
            check_state_dir_permissions(report)
        return report

    def _assert_unable(self, report):
        self.assertEqual(_severities(report, "state_dir_check"), ["warn"])
        message = _messages(report, "state_dir_check")[0]
        self.assertIn("unable to evaluate", message.lower())
        self.assertNotIn(LEAK, _everything(report))

    def test_state_dir_stat_failure_is_reported_not_certified(self):
        self._assert_unable(self._run(dir_mode=OSError(LEAK)))

    def test_secrets_file_stat_failure_is_reported_not_certified(self):
        self._assert_unable(self._run(secrets=OSError(LEAK)))

    def test_world_writable_dir_fails_and_no_pass_accompanies_it(self):
        report = self._run(dir_mode=stat.S_IFDIR | 0o777)
        self.assertEqual(_severities(report, "state_dir_world_writable"), ["fail"])
        self.assertEqual(_severities(report, "state_dir_check"), [])

    def test_world_readable_dir_warns_and_no_pass_accompanies_it(self):
        report = self._run(dir_mode=stat.S_IFDIR | 0o755)
        self.assertEqual(_severities(report, "state_dir_world_readable"), ["warn"])
        self.assertEqual(_severities(report, "state_dir_check"), [])

    def test_world_accessible_secrets_file_fails_and_no_pass_accompanies_it(self):
        report = self._run(secrets=stat.S_IFREG | 0o644)
        self.assertEqual(_severities(report, "secrets_file_perms"), ["fail"])
        self.assertEqual(_severities(report, "state_dir_check"), [])

    def test_windows_reports_skip_because_no_permission_check_ran(self):
        report = self._run(system="Windows")
        self.assertEqual(_severities(report, "state_dir_check"), ["skip"])
        self.assertIn("not applicable", _messages(report, "state_dir_check")[0].lower())

    def test_clean_posix_state_dir_still_passes(self):
        report = self._run()
        self.assertEqual(_severities(report, "state_dir_check"), ["pass"])
        self.assertIn("permissions OK", _messages(report, "state_dir_check")[0])

    def test_clean_posix_state_dir_with_private_secrets_still_passes(self):
        report = self._run(secrets=stat.S_IFREG | 0o600)
        self.assertEqual(_severities(report, "state_dir_check"), ["pass"])

    def test_unconfigured_state_dir_early_return_is_unchanged(self):
        with patch("services.state_dir.get_state_dir", return_value=""):
            report = SecurityReport()
            check_state_dir_permissions(report)
        self.assertEqual(_severities(report, "state_dir_perms"), ["skip"])
        self.assertEqual(_severities(report, "state_dir_check"), [])


if __name__ == "__main__":
    unittest.main()
