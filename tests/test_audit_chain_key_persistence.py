"""Audit chain key resolution: persistence, degraded states and atomic publication."""

import hmac
import json
import os
import tempfile
import threading
import unittest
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
        self.assertTrue(result.ok, result.issues)
        self.assertEqual(self.read_key_file(), b"not-a-hex-key")

    def test_empty_key_file_still_records_a_verifiable_chain(self):
        self.write_key_file(b"")
        with self.assertLogs(AUDIT_LOGGER, level="WARNING"):
            result = self.write_and_verify(1)
        self.assertTrue(result.ok, result.issues)
        self.assertEqual(self.read_key_file(), b"")

    def test_chain_verifies_across_a_restart_with_a_healthy_key(self):
        self.write_and_verify(1)
        self.reset_resolution()
        result = self.write_and_verify(1)
        self.assertTrue(result.ok, result.issues)
        self.assertEqual(result.entries_checked, 2)


if __name__ == "__main__":
    unittest.main()
