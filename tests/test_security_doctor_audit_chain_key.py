"""Security Doctor reports the audit chain key's degraded state, read-only and as a code only.

The audit chain key falls back to an in-process key when its file is invalid, unreadable or cannot
be written (``audit_chain_key_invalid``, ``audit_chain_key_unreadable``,
``audit_chain_key_unpersisted``). The doctor shows that as one WARN row. A healthy key adds no row,
a probe that cannot run is reported as a check that could not run (never as a degraded key), and
the doctor never creates or changes the key file.
"""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from unittest.mock import patch

from services import audit as audit_module
from services import security_doctor_checks, security_doctor_report
from services.security_doctor import (
    SECURITY_DOCTOR_CHECKS,
    VIOLATION_CODE_MAP,
    run_security_doctor,
)

AUDIT_LOGGER = "ComfyUI-OpenClaw.services.audit"
CODE_INVALID = "audit_chain_key_invalid"
CODE_UNREADABLE = "audit_chain_key_unreadable"
CODE_UNPERSISTED = "audit_chain_key_unpersisted"
ALL_CODES = (CODE_INVALID, CODE_UNREADABLE, CODE_UNPERSISTED)
ROW = "audit_chain_key"
CHECK_ROW = "audit_chain_key_check"
VIOLATION = "SEC-AU-001"
UNABLE_MESSAGE = "Audit chain key state unable to evaluate: check_unavailable"
LEAK = "SECRET-LEAK-MARKER-7f3a"
SENTINEL = "SENTINEL-7c1e9b52"
KEY_ENV_NAMES = (
    "OPENCLAW_AUDIT_CHAIN_KEY",
    "MOLTBOT_AUDIT_CHAIN_KEY",
    "OPENCLAW_AUDIT_CHAIN_KEY_PATH",
    "MOLTBOT_AUDIT_CHAIN_KEY_PATH",
)


class DoctorKeyStateCase(unittest.TestCase):
    """Each test gets its own key path and its own audit module state."""

    def setUp(self):
        self.new_scope()

    def new_scope(self):
        """A fresh key directory and module state; the loops over the codes call it again."""
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.directory = self._tmp.name
        self.key_path = os.path.join(self.directory, "audit.key")
        self.log_path = os.path.join(self.directory, "audit.log")

        environ = {k: v for k, v in os.environ.items() if k not in KEY_ENV_NAMES}
        environ["OPENCLAW_AUDIT_CHAIN_KEY_PATH"] = self.key_path
        env_patch = patch.dict(os.environ, environ, clear=True)
        env_patch.start()
        self.addCleanup(env_patch.stop)

        # The same module state that the audit key tests patch: neither a degraded state nor the
        # once-per-process log memory may leak into or out of this module.
        for name, value in (
            ("_AUDIT_CHAIN_KEY", None),
            ("_AUDIT_CHAIN_KEY_STATE", ""),
            ("_LOGGED_AUDIT_KEY_CODES", set()),
            ("_LAST_HASH", None),
            ("AUDIT_LOG_PATH", self.log_path),
        ):
            module_patch = patch.object(audit_module, name, value, create=True)
            module_patch.start()
            self.addCleanup(module_patch.stop)

    # ----- states
    def make_invalid(self):
        with open(self.key_path, "wb") as handle:
            handle.write(b"not-hex-" + SENTINEL.encode("ascii"))

    def make_unreadable(self):
        os.mkdir(self.key_path)

    def make_unpersisted(self):
        # The doctor can only know this once the process has tried to write the key.
        blocker = os.path.join(self.directory, "blocker-" + SENTINEL)
        with open(blocker, "wb") as handle:
            handle.write(b"a regular file where a directory is needed")
        self.key_path = os.path.join(blocker, "audit.key")
        os.environ["OPENCLAW_AUDIT_CHAIN_KEY_PATH"] = self.key_path
        with self.assertLogs(AUDIT_LOGGER, level="WARNING"):
            audit_module._get_audit_chain_key()

    def setup_for(self, code):
        {
            CODE_INVALID: self.make_invalid,
            CODE_UNREADABLE: self.make_unreadable,
            CODE_UNPERSISTED: self.make_unpersisted,
        }[code]()

    # ----- reports
    def run_doctor(self):
        return run_security_doctor()

    @staticmethod
    def rows(report, name):
        return [check for check in report.checks if check.name == name]

    @staticmethod
    def everything(report):
        return json.dumps(report.to_dict()) + "\n" + report.to_human()

    def snapshot(self):
        """Names and bytes of everything under the key directory, to prove nothing changed."""
        found = {}
        for root, directories, files in os.walk(self.directory):
            for name in directories:
                found[os.path.relpath(os.path.join(root, name), self.directory)] = None
            for name in files:
                full = os.path.join(root, name)
                with open(full, "rb") as handle:
                    found[os.path.relpath(full, self.directory)] = handle.read()
        return found


class TestHealthyKeyAddsNothing(DoctorKeyStateCase):
    def registry_without_the_check(self):
        remaining = tuple(
            check
            for check in security_doctor_checks.SECURITY_DOCTOR_CHECKS
            if check.__name__ != "check_audit_chain_key"
        )
        return patch(
            "services.security_doctor_runner.SECURITY_DOCTOR_CHECKS", remaining
        )

    def test_missing_key_file_adds_no_row_and_nothing_is_created(self):
        before = self.snapshot()
        report = self.run_doctor()
        self.assertEqual(self.rows(report, ROW), [])
        self.assertEqual(self.rows(report, CHECK_ROW), [])
        self.assertFalse(os.path.exists(self.key_path))
        self.assertEqual(self.snapshot(), before)

    def test_healthy_report_equals_the_registry_without_the_check(self):
        audit_module._get_audit_chain_key()
        audit_module._AUDIT_CHAIN_KEY = None
        with_check = self.run_doctor().to_dict()
        with self.registry_without_the_check():
            without_check = self.run_doctor().to_dict()
        self.assertEqual(with_check, without_check)

    def test_environment_key_adds_no_row_even_with_an_unusable_file(self):
        self.make_invalid()
        with patch.dict(os.environ, {"OPENCLAW_AUDIT_CHAIN_KEY": "an-external-key"}):
            report = self.run_doctor()
        self.assertEqual(self.rows(report, ROW), [])

    def test_state_of_a_healthy_resolved_key_is_not_changed_by_a_later_file_break(self):
        audit_module._get_audit_chain_key()
        self.make_invalid_over_the_key()
        self.assertEqual(self.rows(self.run_doctor(), ROW), [])

    def make_invalid_over_the_key(self):
        with open(self.key_path, "wb") as handle:
            handle.write(b"not-hex")


class TestDegradedKeyRow(DoctorKeyStateCase):
    def test_each_state_adds_exactly_one_warn_row_with_the_code(self):
        for code in ALL_CODES:
            with self.subTest(code=code):
                self.new_scope()
                self.setup_for(code)
                report = self.run_doctor()
                rows = self.rows(report, ROW)
                self.assertEqual(len(rows), 1)
                row = rows[0]
                self.assertEqual(row.severity, "warn")
                self.assertEqual(row.message, code)
                self.assertEqual(row.category, "audit")
                self.assertTrue(row.remediation.strip())
                self.assertEqual(self.rows(report, CHECK_ROW), [])

    def test_the_row_comes_last_and_everything_else_is_unchanged(self):
        baseline = self.run_doctor()
        self.make_invalid()
        degraded = self.run_doctor()
        self.assertEqual(
            [check.to_dict() for check in degraded.checks[:-1]],
            [check.to_dict() for check in baseline.checks],
        )
        self.assertEqual(degraded.checks[-1].name, ROW)
        self.assertEqual(degraded.environment, baseline.environment)

    def test_violation_code_is_additive_and_not_high_risk(self):
        baseline = self.run_doctor().to_dict()
        self.make_invalid()
        degraded = self.run_doctor().to_dict()
        added = [item for item in degraded["violations"] if item["check"] == ROW]
        self.assertEqual(
            added,
            [
                {
                    "code": VIOLATION,
                    "severity": "warn",
                    "check": ROW,
                    "message": CODE_INVALID,
                    "remediation": added[0].get("remediation", ""),
                }
            ],
        )
        self.assertTrue(added[0]["remediation"])
        self.assertEqual(len(degraded["violations"]), len(baseline["violations"]) + 1)
        self.assertEqual(degraded["high_risk_mode"], baseline["high_risk_mode"])
        self.assertEqual(degraded["high_risk_reasons"], baseline["high_risk_reasons"])

    def test_posture_exit_code_schema_and_counts(self):
        base_report = self.run_doctor()
        base = base_report.to_dict()
        self.make_unreadable()
        report = self.run_doctor()
        data = report.to_dict()
        self.assertEqual(data["schema_version"], "1.0")
        self.assertEqual(set(data), set(base))
        self.assertEqual(data["posture"], base["posture"])
        # The command line exits 1 only for a FAIL: a WARN must not change it.
        self.assertEqual(report.has_failures, base_report.has_failures)
        self.assertEqual(data["risk_score"], base["risk_score"] + 3)
        self.assertEqual(
            data["summary"].get("warn", 0), base["summary"].get("warn", 0) + 1
        )
        self.assertEqual(data["summary"].get("fail", 0), base["summary"].get("fail", 0))

    def test_the_doctor_never_creates_or_changes_the_key_file(self):
        for code in (CODE_INVALID, CODE_UNREADABLE):
            with self.subTest(code=code):
                self.new_scope()
                self.setup_for(code)
                before = self.snapshot()
                self.run_doctor()
                self.assertEqual(self.snapshot(), before)
                self.assertIsNone(audit_module._AUDIT_CHAIN_KEY)

    def test_state_of_the_resolved_key_wins_over_the_file(self):
        self.make_invalid()
        with self.assertLogs(AUDIT_LOGGER, level="WARNING"):
            audit_module._get_audit_chain_key()
        with open(self.key_path, "wb") as handle:
            handle.write(os.urandom(32).hex().encode("ascii"))
        rows = self.rows(self.run_doctor(), ROW)
        self.assertEqual([row.message for row in rows], [CODE_INVALID])

    def test_no_key_bytes_path_or_exception_text_anywhere_in_the_report(self):
        for code in ALL_CODES:
            with self.subTest(code=code):
                self.new_scope()
                self.setup_for(code)
                text = self.everything(self.run_doctor())
                for forbidden in (SENTINEL, self.key_path, self.directory, LEAK):
                    self.assertNotIn(forbidden, text)
                key = audit_module._AUDIT_CHAIN_KEY
                if key is not None:
                    self.assertNotIn(key.hex(), text)

    def test_the_doctor_logs_nothing_about_the_key(self):
        self.make_invalid()
        with self.assertNoLogs(AUDIT_LOGGER, level="DEBUG"):
            self.run_doctor()


class TestCheckThatCouldNotRun(DoctorKeyStateCase):
    def test_a_probe_that_raises_reports_exactly_the_could_not_run_row(self):
        baseline_report = self.run_doctor()
        baseline = baseline_report.to_dict()
        with patch.object(
            audit_module,
            "audit_chain_key_status",
            side_effect=RuntimeError(LEAK),
            create=True,
        ):
            report = self.run_doctor()
        rows = self.rows(report, CHECK_ROW)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0].severity, "warn")
        self.assertEqual(rows[0].message, UNABLE_MESSAGE)
        self.assertEqual(rows[0].category, "audit")
        self.assertTrue(rows[0].remediation.strip())
        self.assertEqual(self.rows(report, ROW), [])

        data = report.to_dict()
        self.assertNotIn(VIOLATION, json.dumps(data["violations"]))
        self.assertEqual(data["violations"], baseline["violations"])
        self.assertEqual(data["posture"], baseline["posture"])
        self.assertEqual(report.has_failures, baseline_report.has_failures)
        self.assertEqual(data["risk_score"], baseline["risk_score"] + 3)
        self.assertNotIn(LEAK, self.everything(report))

    def test_the_could_not_run_row_never_appears_for_a_healthy_probe(self):
        self.assertEqual(self.rows(self.run_doctor(), CHECK_ROW), [])


class TestRegistration(unittest.TestCase):
    def test_the_check_is_registered_last_and_exported(self):
        self.assertEqual(SECURITY_DOCTOR_CHECKS[-1].__name__, "check_audit_chain_key")
        self.assertIn("check_audit_chain_key", security_doctor_checks.__all__)
        self.assertIs(
            security_doctor_checks.check_audit_chain_key, SECURITY_DOCTOR_CHECKS[-1]
        )

    def test_violation_code_is_mapped_for_the_degraded_row_only(self):
        self.assertEqual(VIOLATION_CODE_MAP.get(ROW), VIOLATION)
        self.assertNotIn(CHECK_ROW, VIOLATION_CODE_MAP)
        self.assertNotIn(VIOLATION, security_doctor_report._HIGH_RISK_CODES)
        self.assertEqual(
            [name for name, code in VIOLATION_CODE_MAP.items() if code == VIOLATION],
            [ROW],
        )


if __name__ == "__main__":
    unittest.main()
