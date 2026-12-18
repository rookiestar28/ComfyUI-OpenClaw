"""Audit chain key resolution: persistence, degraded states and atomic publication."""

import contextlib
import hmac
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from services import audit as audit_module

KEY_ENV_NAMES = (
    "OPENCLAW_AUDIT_CHAIN_KEY",
    "MOLTBOT_AUDIT_CHAIN_KEY",
    "OPENCLAW_AUDIT_CHAIN_KEY_PATH",
    "MOLTBOT_AUDIT_CHAIN_KEY_PATH",
)
AUDIT_LOGGER = "ComfyUI-OpenClaw.services.audit"
CODE_INVALID = "audit_chain_key_invalid"
CODE_UNREADABLE = "audit_chain_key_unreadable"
CODE_UNPERSISTED = "audit_chain_key_unpersisted"

# Built from numbers so that no tool can rewrite an escape sequence in this file.
UNUSABLE_KEY_FILES = {
    "empty": b"",
    "whitespace": b"  " + bytes([10, 9]) + b" ",
    "not_hex": b"not-a-hex-key",
    "odd_length": b"abc",
    "not_utf8": bytes([255, 254, 0, 128]),
}


class AuditChainKeyTestCase(unittest.TestCase):
    def setUp(self):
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

        # The new module state is patched together with the cached key, so that neither a
        # degraded state nor the once-per-process log memory can leak between tests or
        # into other modules. create=True keeps this module usable on a base without them.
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
        self.reset_resolution()

    def reset_resolution(self):
        """Forget the cached key and the once-per-process log memory (a 'restart')."""
        audit_module._AUDIT_CHAIN_KEY = None
        audit_module._LAST_HASH = None
        getattr(audit_module, "_LOGGED_AUDIT_KEY_CODES", set()).clear()

    def state(self):
        return getattr(audit_module, "_AUDIT_CHAIN_KEY_STATE", "<missing>")

    def write_key_file(self, content):
        with open(self.key_path, "wb") as handle:
            handle.write(content)

    def read_key_file(self):
        with open(self.key_path, "rb") as handle:
            return handle.read()


class TestPersistedKeyIsUsedUnchanged(AuditChainKeyTestCase):
    def test_valid_file_is_used_and_not_rewritten(self):
        persisted = bytes(range(32))
        self.write_key_file(persisted.hex().encode("ascii"))
        key = audit_module._get_audit_chain_key()
        self.assertEqual(key, persisted)
        self.assertEqual(audit_module._get_audit_chain_key(), persisted)
        self.assertEqual(self.read_key_file(), persisted.hex().encode("ascii"))

    def test_healthy_resolution_leaves_the_degraded_state_empty(self):
        self.write_key_file(bytes(range(32)).hex().encode("ascii"))
        audit_module._get_audit_chain_key()
        self.assertEqual(self.state(), "")
        self.reset_resolution()
        os.remove(self.key_path)
        audit_module._get_audit_chain_key()
        self.assertEqual(self.state(), "")

    def test_hand_made_keys_of_any_length_stay_valid(self):
        for name, content, expected in (
            ("short", b"0a0b0c0d", bytes([10, 11, 12, 13])),
            ("upper", b"0A0B0C0D", bytes([10, 11, 12, 13])),
            ("padded", b"  0a0b0c0d  ", bytes([10, 11, 12, 13])),
            ("long", (b"ab" * 64), bytes([171]) * 64),
        ):
            with self.subTest(case=name):
                self.reset_resolution()
                self.write_key_file(content)
                with self.assertNoLogs(AUDIT_LOGGER, level="WARNING"):
                    key = audit_module._get_audit_chain_key()
                self.assertEqual(key, expected)
                self.assertEqual(self.read_key_file(), content)

    def test_environment_key_wins_and_the_file_is_never_touched(self):
        with patch.dict(os.environ, {"OPENCLAW_AUDIT_CHAIN_KEY": "env-secret"}):
            key = audit_module._get_audit_chain_key()
        self.assertEqual(key, b"env-secret")
        self.assertFalse(os.path.exists(self.key_path))

    def test_chain_hash_keeps_its_format_and_algorithm(self):
        entry = {"action": "key.test", "outcome": "ok", "status_code": 200}
        with patch.dict(os.environ, {"OPENCLAW_AUDIT_CHAIN_KEY": "fixed-key"}):
            actual = audit_module._chain_hash("GENESIS", entry)
        payload = json.dumps(
            entry, sort_keys=True, separators=(",", ":"), ensure_ascii=True
        )
        expected = hmac.digest(
            b"fixed-key", ("GENESIS|" + payload).encode("utf-8"), "sha256"
        ).hex()
        self.assertEqual(actual, expected)


class TestAbsentKeyIsPublishedOnce(AuditChainKeyTestCase):
    def test_absent_file_is_created_with_the_returned_key(self):
        key = audit_module._get_audit_chain_key()
        self.assertEqual(len(key), 32)
        self.assertEqual(self.read_key_file(), key.hex().encode("ascii"))
        self.assertEqual(os.listdir(self.directory), ["audit.key"])

    def test_key_survives_a_restart(self):
        first = audit_module._get_audit_chain_key()
        self.reset_resolution()
        self.assertEqual(audit_module._get_audit_chain_key(), first)

    def test_two_threads_share_one_key_and_one_file(self):
        results = []
        barrier = threading.Barrier(2)

        def worker():
            barrier.wait()
            results.append(audit_module._get_audit_chain_key())

        threads = [threading.Thread(target=worker) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(10)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0], results[1])
        self.assertEqual(self.read_key_file(), results[0].hex().encode("ascii"))
        self.assertEqual(os.listdir(self.directory), ["audit.key"])

    def test_loser_of_the_publish_race_adopts_the_winners_complete_key(self):
        winner = bytes(range(32))

        def lose_the_race(source, destination, *args, **kwargs):
            with open(destination, "wb") as handle:
                handle.write(winner.hex().encode("ascii"))
            raise FileExistsError(destination)

        with patch.object(audit_module.os, "link", side_effect=lose_the_race):
            key = audit_module._get_audit_chain_key()
        self.assertEqual(key, winner)
        self.assertEqual(self.read_key_file(), winner.hex().encode("ascii"))
        self.assertEqual(os.listdir(self.directory), ["audit.key"])

    def test_filesystem_without_hard_links_falls_back_to_exclusive_create(self):
        with patch.object(
            audit_module.os, "link", side_effect=OSError("hard links unsupported")
        ):
            key = audit_module._get_audit_chain_key()
        self.assertEqual(self.read_key_file(), key.hex().encode("ascii"))
        self.assertEqual(os.listdir(self.directory), ["audit.key"])


class TestDegradedStatesNeverRaise(AuditChainKeyTestCase):
    def assert_degraded(self, expected_code, secret_texts):
        with self.assertLogs(AUDIT_LOGGER, level="WARNING") as captured:
            key = audit_module._get_audit_chain_key()
        self.assertEqual(len(key), 32)
        self.assertEqual(self.state(), expected_code)
        messages = [record.getMessage() for record in captured.records]
        self.assertEqual(len(messages), 1)
        self.assertIn(expected_code, messages[0])
        for text in (key.hex(), self.key_path, *secret_texts):
            self.assertNotIn(text, messages[0])
        # The key stays usable in this process and is stable for it.
        with self.assertNoLogs(AUDIT_LOGGER, level="WARNING"):
            self.assertEqual(audit_module._get_audit_chain_key(), key)
        return key

    def test_unusable_key_file_gets_an_in_process_key_and_stays_untouched(self):
        for name, content in UNUSABLE_KEY_FILES.items():
            with self.subTest(case=name):
                self.reset_resolution()
                self.write_key_file(content)
                printable = content.strip() and all(byte < 128 for byte in content)
                texts = [content.decode("ascii")] if printable else []
                self.assert_degraded(CODE_INVALID, texts)
                self.assertEqual(self.read_key_file(), content)

    def test_unreadable_key_path_is_reported_and_left_in_place(self):
        os.mkdir(self.key_path)
        self.assert_degraded(CODE_UNREADABLE, [])
        self.assertTrue(os.path.isdir(self.key_path))
        self.assertEqual(os.listdir(self.key_path), [])

    def test_unpersistable_key_is_reported(self):
        blocker = os.path.join(self.directory, "blocker")
        with open(blocker, "wb") as handle:
            handle.write(b"a regular file where a directory is needed")
        self.key_path = os.path.join(blocker, "audit.key")
        with patch.dict(os.environ, {"OPENCLAW_AUDIT_CHAIN_KEY_PATH": self.key_path}):
            self.assert_degraded(CODE_UNPERSISTED, [])
        self.assertFalse(os.path.exists(self.key_path))

    def test_each_code_is_logged_once_per_process(self):
        self.write_key_file(b"not-a-hex-key")
        with self.assertLogs(AUDIT_LOGGER, level="WARNING") as captured:
            audit_module._get_audit_chain_key()
            audit_module._AUDIT_CHAIN_KEY = None
            audit_module._get_audit_chain_key()
        self.assertEqual(len(captured.records), 1)


class TestAuditEventsAreNeverDropped(AuditChainKeyTestCase):
    def write_and_verify(self, count):
        for index in range(count):
            audit_module._write_audit_entry(
                {"ts": 1.0 + index, "action": "key.test", "outcome": "ok"}
            )
        return audit_module.verify_audit_chain(self.log_path)

    def test_corrupt_key_file_still_records_a_verifiable_chain(self):
        self.write_key_file(b"not-a-hex-key")
        with self.assertLogs(AUDIT_LOGGER, level="WARNING"):
            result = self.write_and_verify(2)
        with open(self.log_path, "r", encoding="utf-8") as handle:
            stored = [json.loads(line) for line in handle if line.strip()]
        self.assertEqual(len(stored), 2)
        for item in stored:
            self.assertEqual(
                set(item),
                {"ts", "action", "outcome", "prev_hash", "entry_hash"},
            )
        # The verifier fails closed under a degraded key (ok is False). The exact issue list
        # proves that the chain itself still verifies: no break issue, only the key state.
        self.assertFalse(result.ok)
        self.assertEqual([i.code for i in result.issues], [DEGRADED_ISSUE])
        self.assertEqual(result.entries_checked, 2)
        self.assertEqual(result.chain_key_state, CODE_INVALID)
        self.assertEqual(self.read_key_file(), b"not-a-hex-key")

    def test_empty_key_file_still_records_a_verifiable_chain(self):
        self.write_key_file(b"")
        with self.assertLogs(AUDIT_LOGGER, level="WARNING"):
            result = self.write_and_verify(1)
        # Same rule as above: ok is False under a degraded key, and the exact issue list
        # proves that the chain itself still verifies. An empty key file reads as invalid.
        self.assertFalse(result.ok)
        self.assertEqual([i.code for i in result.issues], [DEGRADED_ISSUE])
        self.assertEqual(result.entries_checked, 1)
        self.assertEqual(result.chain_key_state, CODE_INVALID)
        self.assertEqual(self.read_key_file(), b"")

    def test_chain_verifies_across_a_restart_with_a_healthy_key(self):
        self.write_and_verify(1)
        self.reset_resolution()
        result = self.write_and_verify(1)
        self.assertTrue(result.ok, result.issues)
        self.assertEqual(result.entries_checked, 2)


# ---------------------------------------------------------------------------
# Surfacing the degraded key state: the read-only accessor and the chain verifier.
# ---------------------------------------------------------------------------

SENTINEL = "SENTINEL-7c1e9b52"
ALL_CODES = (CODE_INVALID, CODE_UNREADABLE, CODE_UNPERSISTED)
DEGRADED_ISSUE = "audit_chain_key_degraded"


def _degraded_message(code):
    return (
        f"Audit chain key is degraded: {code}. "
        "A verification result cannot establish integrity."
    )


def _load_verify_script():
    module_path = (
        Path(__file__).resolve().parents[1] / "scripts" / "verify_audit_chain.py"
    )
    spec = importlib.util.spec_from_file_location(
        "verify_audit_chain_state", module_path
    )
    if spec is None or spec.loader is None:
        raise RuntimeError("Failed to load verify_audit_chain.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ChainKeyStateCase(AuditChainKeyTestCase):
    """Builds each degraded state with a sentinel in the key text and in the key path."""

    def new_scope(self):
        """A fresh key directory and a forgotten key, so no subtest sees another one's files.

        The environment and the audit log path are patched by the base class, which restores them.
        """
        self.directory = tempfile.mkdtemp(prefix="openclaw_key_state_")
        self.addCleanup(shutil.rmtree, self.directory, ignore_errors=True)
        self.key_path = os.path.join(self.directory, "audit.key")
        self.log_path = os.path.join(self.directory, "audit.log")
        os.environ["OPENCLAW_AUDIT_CHAIN_KEY_PATH"] = self.key_path
        audit_module.AUDIT_LOG_PATH = self.log_path
        self.reset_resolution()

    def valid_key_bytes(self):
        return os.urandom(32).hex().encode("ascii")

    def make_invalid(self):
        self.write_key_file(b"not-hex-" + SENTINEL.encode("ascii"))

    def make_unreadable(self):
        os.mkdir(self.key_path)

    def make_unpersisted(self):
        # A regular file where the key directory is needed: the key can never be published.
        blocker = os.path.join(self.directory, "blocker-" + SENTINEL)
        with open(blocker, "wb") as handle:
            handle.write(b"a regular file where a directory is needed")
        self.key_path = os.path.join(blocker, "audit.key")
        os.environ["OPENCLAW_AUDIT_CHAIN_KEY_PATH"] = self.key_path

    def setup_for(self, code):
        {
            CODE_INVALID: self.make_invalid,
            CODE_UNREADABLE: self.make_unreadable,
            CODE_UNPERSISTED: self.make_unpersisted,
        }[code]()

    def write_chain(self, count=2):
        for index in range(count):
            audit_module._write_audit_entry(
                {"ts": 1.0 + index, "action": "key.test", "outcome": "ok"}
            )

    def degraded_chain_result(self, code):
        """A chain written under the degraded in-process key, then verified."""
        self.setup_for(code)
        with self.assertLogs(AUDIT_LOGGER, level="WARNING"):
            self.write_chain(2)
        return audit_module.verify_audit_chain(self.log_path)


class TestChainKeyStatusAccessor(ChainKeyStateCase):
    def status(self):
        return audit_module.audit_chain_key_status()

    def test_healthy_key_file_reports_no_state(self):
        audit_module._get_audit_chain_key()
        self.reset_resolution()
        self.assertEqual(self.status(), "")
        self.assertIsNone(audit_module._AUDIT_CHAIN_KEY)

    def test_missing_key_file_is_healthy_in_waiting_and_is_never_created(self):
        self.assertEqual(self.status(), "")
        self.assertFalse(os.path.exists(self.key_path))
        self.assertIsNone(audit_module._AUDIT_CHAIN_KEY)

    def test_environment_key_reports_no_state_even_with_an_unusable_file(self):
        self.write_key_file(b"not-hex")
        with patch.dict(os.environ, {"OPENCLAW_AUDIT_CHAIN_KEY": "an-external-key"}):
            self.assertEqual(self.status(), "")
        self.assertEqual(self.read_key_file(), b"not-hex")

    def test_empty_environment_key_is_not_a_key(self):
        self.write_key_file(b"not-hex")
        with patch.dict(os.environ, {"OPENCLAW_AUDIT_CHAIN_KEY": ""}):
            self.assertEqual(self.status(), CODE_INVALID)

    def test_unusable_key_file_is_reported_before_the_key_is_resolved(self):
        for name, content in UNUSABLE_KEY_FILES.items():
            with self.subTest(case=name):
                self.reset_resolution()
                self.write_key_file(content)
                self.assertEqual(self.status(), CODE_INVALID)
                self.assertIsNone(audit_module._AUDIT_CHAIN_KEY)
                self.assertEqual(self.read_key_file(), content)

    def test_unreadable_key_path_is_reported_and_left_in_place(self):
        self.make_unreadable()
        self.assertEqual(self.status(), CODE_UNREADABLE)
        self.assertTrue(os.path.isdir(self.key_path))
        self.assertEqual(os.listdir(self.key_path), [])

    def test_state_of_the_resolved_key_wins_over_the_file_probe(self):
        self.write_key_file(b"not-hex")
        with self.assertLogs(AUDIT_LOGGER, level="WARNING"):
            audit_module._get_audit_chain_key()
        # The file is repaired on disk, but this process still uses its in-process key.
        self.write_key_file(self.valid_key_bytes())
        self.assertEqual(self.status(), CODE_INVALID)

        self.reset_resolution()
        self.write_key_file(self.valid_key_bytes())
        audit_module._get_audit_chain_key()
        # The key in use came from a healthy file, so a later break on disk changes nothing.
        self.write_key_file(b"not-hex")
        self.assertEqual(self.status(), "")

    def test_unpersisted_is_known_only_after_the_key_was_resolved(self):
        self.make_unpersisted()
        self.assertEqual(self.status(), "")
        self.assertIsNone(audit_module._AUDIT_CHAIN_KEY)
        with self.assertLogs(AUDIT_LOGGER, level="WARNING"):
            audit_module._get_audit_chain_key()
        self.assertEqual(self.status(), CODE_UNPERSISTED)

    def test_key_path_that_cannot_be_classified_never_raises(self):
        # chr(0) keeps the NUL byte out of the source text. open() raises ValueError for it.
        unusable_path = "bad" + chr(0) + "path"
        with patch.object(
            audit_module, "_default_audit_chain_key_path", return_value=unusable_path
        ):
            self.assertEqual(self.status(), CODE_UNREADABLE)

    def test_accessor_returns_a_code_only_and_logs_nothing(self):
        self.make_invalid()
        with self.assertNoLogs(AUDIT_LOGGER, level="DEBUG"):
            value = self.status()
        self.assertIn(value, ("",) + ALL_CODES)
        self.assertNotIn(SENTINEL, value)


class TestVerifierSurfacesKeyState(ChainKeyStateCase):
    BASE_KEYS = [
        "ok",
        "files_checked",
        "entries_checked",
        "window_start_prev_hash",
        "terminal_hash",
        "window_truncated",
        "issues",
    ]

    def test_healthy_key_leaves_the_result_unchanged(self):
        self.write_chain(2)
        result = audit_module.verify_audit_chain(self.log_path)
        self.assertTrue(result.ok, result.issues)
        data = result.to_dict()
        self.assertEqual(list(data), self.BASE_KEYS)
        self.assertEqual(data["issues"], [])
        self.assertNotIn("chain_key_state", json.dumps(data))

    def test_environment_key_leaves_the_result_unchanged(self):
        self.write_key_file(b"not-hex")
        with patch.dict(os.environ, {"OPENCLAW_AUDIT_CHAIN_KEY": "an-external-key"}):
            self.reset_resolution()
            self.write_chain(2)
            data = audit_module.verify_audit_chain(self.log_path).to_dict()
        self.assertEqual(list(data), self.BASE_KEYS)
        self.assertTrue(data["ok"])

    def test_each_code_is_reported_exactly_and_fails_closed(self):
        for code in ALL_CODES:
            with self.subTest(code=code):
                self.new_scope()
                result = self.degraded_chain_result(code)
                # The chain itself verifies under the in-process key; only the key state fails it.
                self.assertEqual(result.entries_checked, 2)
                self.assertFalse(result.ok)
                self.assertEqual(result.chain_key_state, code)
                self.assertEqual(
                    [(issue.code, issue.message) for issue in result.issues],
                    [(DEGRADED_ISSUE, _degraded_message(code))],
                )
                data = result.to_dict()
                self.assertEqual(data["chain_key_state"], code)
                self.assertEqual(list(data), [*self.BASE_KEYS, "chain_key_state"])

    def test_no_key_bytes_path_or_exception_text_in_the_result(self):
        for code in ALL_CODES:
            with self.subTest(code=code):
                self.new_scope()
                result = self.degraded_chain_result(code)
                data = result.to_dict()
                full_text = json.dumps(data)
                # GUARD: json.dumps escapes every backslash, so a raw search for a Windows path never
                # matches and the check passes without checking anything. Search the raw and the escaped
                # form, and prove with a positive control that the escaped form is findable in this text.
                # files_checked legitimately names the audit log, which lives in the key directory, so
                # it is checked on its own and left out of the scan by name.
                self.assertEqual(data["files_checked"], [self.log_path])
                self.assertIn(json.dumps(self.log_path)[1:-1], full_text)
                scanned_text = json.dumps(
                    {
                        name: value
                        for name, value in data.items()
                        if name != "files_checked"
                    }
                )
                for forbidden in (SENTINEL, self.key_path, self.directory):
                    for form in (forbidden, json.dumps(forbidden)[1:-1]):
                        self.assertNotIn(form, scanned_text)
                self.assertNotIn(audit_module._AUDIT_CHAIN_KEY.hex(), full_text)

    def test_restart_with_a_broken_key_file_reports_the_state_and_the_mismatch(self):
        self.write_chain(2)
        self.reset_resolution()
        self.make_invalid()
        with self.assertLogs(AUDIT_LOGGER, level="WARNING"):
            result = audit_module.verify_audit_chain(self.log_path)
        self.assertFalse(result.ok)
        self.assertEqual(result.chain_key_state, CODE_INVALID)
        codes = [issue.code for issue in result.issues]
        self.assertIn(DEGRADED_ISSUE, codes)
        self.assertGreater(len(codes), 1, "the old chain no longer verifies either")

    def test_chain_without_files_still_reports_a_broken_key_file(self):
        self.make_invalid()
        result = audit_module.verify_audit_chain(self.log_path)
        self.assertFalse(result.ok)
        self.assertEqual(result.chain_key_state, CODE_INVALID)
        self.assertEqual(
            [issue.code for issue in result.issues], ["missing_chain", DEGRADED_ISSUE]
        )
        self.assertEqual(self.read_key_file(), b"not-hex-" + SENTINEL.encode("ascii"))

    def test_chain_without_files_and_without_a_key_file_creates_nothing(self):
        result = audit_module.verify_audit_chain(self.log_path)
        self.assertEqual([issue.code for issue in result.issues], ["missing_chain"])
        self.assertEqual(result.chain_key_state, "")
        self.assertFalse(os.path.exists(self.key_path))


class TestVerifierScriptOutput(ChainKeyStateCase):
    def run_script(self, *flags):
        script = _load_verify_script()
        buffer = io.StringIO()
        argv = ["verify_audit_chain.py", "--path", self.log_path, *flags]
        with patch.object(sys, "argv", argv), contextlib.redirect_stdout(buffer):
            code = script.main()
        return code, buffer.getvalue()

    def test_healthy_human_output_has_no_key_state_line(self):
        self.write_chain(2)
        code, text = self.run_script()
        self.assertEqual(code, 0)
        self.assertEqual(
            [line.split(":")[0] for line in text.splitlines()],
            [
                "Audit Chain Verification",
                "Files checked",
                "Entries checked",
                "Window start prev_hash",
                "Terminal hash",
                "Window truncated",
            ],
        )

    def test_degraded_human_output_names_the_code_and_exits_nonzero(self):
        for code_name in ALL_CODES:
            with self.subTest(code=code_name):
                self.new_scope()
                self.degraded_chain_result(code_name)
                code, text = self.run_script()
                lines = text.splitlines()
                self.assertEqual(code, 1)
                self.assertEqual(lines[0], "Audit Chain Verification: FAIL")
                self.assertIn(f"Chain key state: {code_name}", lines)
                self.assertLess(
                    lines.index(f"Chain key state: {code_name}"), lines.index("Issues:")
                )
                self.assertIn(
                    f"- {DEGRADED_ISSUE} at :0 -> {_degraded_message(code_name)}", lines
                )
                for forbidden in (SENTINEL, self.key_path, self.directory):
                    self.assertNotIn(forbidden, text)

    def test_degraded_json_output_carries_the_code(self):
        self.degraded_chain_result(CODE_INVALID)
        code, text = self.run_script("--json")
        data = json.loads(text)
        self.assertEqual(code, 1)
        self.assertEqual(data["chain_key_state"], CODE_INVALID)
        self.assertFalse(data["ok"])
        self.assertNotIn(SENTINEL, text)

    def test_healthy_json_output_has_no_key_state_field(self):
        self.write_chain(2)
        code, text = self.run_script("--json")
        self.assertEqual(code, 0)
        self.assertNotIn("chain_key_state", json.loads(text))


if __name__ == "__main__":
    unittest.main()
