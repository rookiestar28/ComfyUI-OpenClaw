"""
Request-controlled token and signature comparisons must never raise.

``hmac.compare_digest`` raises ``TypeError`` when a ``str`` operand holds a non-ASCII
character, and ``str.encode("utf-8")`` raises ``UnicodeEncodeError`` for a lone
surrogate. aiohttp decodes header values with ``utf-8`` and ``surrogateescape``, so a
remote client reaches both cases (a real non-ASCII character, or invalid UTF-8 bytes
that become a lone surrogate). Every site below must reject such input as a plain
mismatch.

All values are synthetic and non-secret. They are built with chr() on purpose: an escape
sequence in this source could be decoded by an editor or a tool and change the value.
"""

import ast
import asyncio
import hashlib
import hmac
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from services.webhook_auth import constant_time_compare as services_compare
from services.webhook_auth import verify_bearer, verify_hmac

NON_ASCII = "caf" + chr(0xE9)
LONE_SURROGATE = "bad" + chr(0xDCFF)
UNREADABLE = {"non_ascii": NON_ASCII, "lone_surrogate": LONE_SURROGATE}

REPO_ROOT = Path(__file__).resolve().parents[1]


class _Request:
    def __init__(self, headers=None):
        self.headers = dict(headers or {})


def _connector_compare():
    from connector.security_profile import constant_time_compare

    return constant_time_compare


class TestSharedComparisonVectors(unittest.TestCase):
    """Both helpers (one per runtime unit) must behave identically."""

    VECTORS = (
        ("ascii_equal", "token-1", "token-1", True),
        ("ascii_unequal", "token-1", "token-2", False),
        ("ascii_prefix", "token", "token-1", False),
        ("both_empty", "", "", True),
        ("left_empty", "", "token", False),
        ("right_empty", "token", "", False),
        ("non_ascii_equal", NON_ASCII, NON_ASCII, True),
        ("non_ascii_vs_ascii", NON_ASCII, "cafe", False),
        ("non_ascii_unequal", NON_ASCII, NON_ASCII + "x", False),
        ("surrogate_vs_ascii", LONE_SURROGATE, "bad", False),
        ("ascii_vs_surrogate", "bad", LONE_SURROGATE, False),
        # An unencodable operand can never match, even against itself.
        ("surrogate_vs_itself", LONE_SURROGATE, LONE_SURROGATE, False),
    )

    def _check(self, compare):
        for name, left, right, expected in self.VECTORS:
            with self.subTest(vector=name):
                self.assertIs(compare(left, right), expected)

    def test_services_helper_vectors(self):
        self._check(services_compare)

    def test_connector_helper_vectors(self):
        self._check(_connector_compare())

    def test_helpers_compare_bytes_with_compare_digest(self):
        for label, compare in (
            ("services", services_compare),
            ("connector", _connector_compare()),
        ):
            with self.subTest(helper=label):
                with patch("hmac.compare_digest", wraps=hmac.compare_digest) as spy:
                    self.assertTrue(compare("token-1", "token-1"))
                spy.assert_called_once()
                left, right = spy.call_args.args
                self.assertIsInstance(left, bytes)
                self.assertIsInstance(right, bytes)

    def test_services_helper_lives_in_a_standard_library_only_leaf(self):
        # IMPORTANT: the helper must stay in a module with no repository imports. Defining it
        # in webhook_auth (which lazily imports the telemetry stack) makes every importer,
        # access_control included, join the accepted security-telemetry import cycle.
        from services import constant_time

        self.assertIs(services_compare, constant_time.constant_time_compare)
        tree = ast.parse(
            (REPO_ROOT / "services/constant_time.py").read_text(encoding="utf-8")
        )
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom):
                self.assertEqual(node.level, 0)
                self.assertEqual(node.module, "__future__")
            elif isinstance(node, ast.Import):
                self.assertEqual([alias.name for alias in node.names], ["hmac"])

    def test_connector_files_gain_no_services_dependency(self):
        # The connector can run without the `services` package; Slack already treats it
        # as optional. A hard import here would make the connector depend on it.
        for relative in (
            "connector/security_profile.py",
            "connector/media_store.py",
            "connector/platforms/slack_webhook.py",
            "connector/platforms/wechat_webhook.py",
        ):
            with self.subTest(file=relative):
                # Inspect import nodes only: the helper's docstring legitimately names its
                # `services` twin, so a plain-text search would flag the explanation itself.
                # Module-level imports are the hard dependencies: none may reach `services`.
                # Slack keeps one pre-existing, guarded `services` import inside a function,
                # so only `webhook_auth` is checked everywhere in the file.
                tree = ast.parse((REPO_ROOT / relative).read_text(encoding="utf-8"))
                for node in tree.body:
                    if isinstance(node, ast.ImportFrom):
                        self.assertFalse((node.module or "").startswith("services"))
                    elif isinstance(node, ast.Import):
                        for alias in node.names:
                            self.assertFalse(alias.name.startswith("services"))
                for node in ast.walk(tree):
                    if isinstance(node, ast.ImportFrom):
                        self.assertNotIn("webhook_auth", node.module or "")
                    elif isinstance(node, ast.Import):
                        for alias in node.names:
                            self.assertNotIn("webhook_auth", alias.name)


class TestWebhookAuthSites(unittest.TestCase):
    def test_verify_bearer_rejects_unreadable_tokens(self):
        env = {"OPENCLAW_WEBHOOK_BEARER_TOKEN": "bearer-secret"}
        with patch.dict(os.environ, env, clear=True):
            for kind, value in UNREADABLE.items():
                with self.subTest(kind=kind):
                    request = _Request({"Authorization": "Bearer " + value})
                    self.assertEqual(verify_bearer(request), (False, "invalid_token"))

    def test_verify_bearer_keeps_ascii_behaviour(self):
        env = {"OPENCLAW_WEBHOOK_BEARER_TOKEN": "bearer-secret"}
        with patch.dict(os.environ, env, clear=True):
            good = _Request({"Authorization": "Bearer bearer-secret"})
            self.assertEqual(verify_bearer(good), (True, ""))
            bad = _Request({"Authorization": "Bearer bearer-secreT"})
            self.assertEqual(verify_bearer(bad), (False, "invalid_token"))

    def test_verify_hmac_rejects_unreadable_signatures(self):
        env = {"OPENCLAW_WEBHOOK_HMAC_SECRET": "hmac-secret"}
        with patch.dict(os.environ, env, clear=True):
            for kind, value in UNREADABLE.items():
                with self.subTest(kind=kind):
                    request = _Request({"X-OpenClaw-Signature": "sha256=" + value})
                    self.assertEqual(
                        verify_hmac(request, b"{}"), (False, "invalid_signature")
                    )


class TestSidecarAndBridgeSites(unittest.TestCase):
    def test_mtls_binding_rejects_unreadable_fingerprints(self):
        from services.sidecar.auth import validate_mtls_binding

        env = {
            "OPENCLAW_BRIDGE_MTLS_ENABLED": "true",
            "OPENCLAW_BRIDGE_DEVICE_CERT_MAP": "dev1:abc123",
        }
        with patch.dict(os.environ, env, clear=True):
            for kind, value in UNREADABLE.items():
                with self.subTest(kind=kind):
                    request = _Request({"X-Client-Cert-Hash": value})
                    ok, _message = validate_mtls_binding(request, "dev1")
                    self.assertFalse(ok)

    def test_device_token_rejects_unreadable_tokens(self):
        from services.bridge_token_lifecycle import BridgeTokenStore
        from services.sidecar.auth import validate_device_token

        env = {
            "OPENCLAW_BRIDGE_ENABLED": "1",
            "OPENCLAW_BRIDGE_DEVICE_TOKEN": "expected-device-token",
        }
        store = BridgeTokenStore()
        with (
            patch.dict(os.environ, env, clear=True),
            patch(
                "services.bridge_token_lifecycle.get_token_store", return_value=store
            ),
        ):
            for kind, value in UNREADABLE.items():
                with self.subTest(kind=kind):
                    request = _Request(
                        {
                            "X-OpenClaw-Device-Id": "dev1",
                            "X-OpenClaw-Device-Token": value,
                        }
                    )
                    self.assertEqual(
                        validate_device_token(request),
                        (False, "Invalid device token", None),
                    )

    def test_token_store_rejects_unreadable_tokens(self):
        from services.bridge_token_lifecycle import BridgeTokenStore

        store = BridgeTokenStore()
        issued = store.issue_token("dev1")
        self.assertTrue(store.validate_token(issued.device_token).ok)
        for kind, value in UNREADABLE.items():
            with self.subTest(kind=kind):
                result = store.validate_token(value)
                self.assertFalse(result.ok)
                self.assertEqual(result.reject_reason, "unknown_token")


class TestChatopsAndCallbackSites(unittest.TestCase):
    def test_webhook_adapter_rejects_unreadable_signatures(self):
        from services.chatops.webhook_adapter import WebhookTransportAdapter

        adapter = WebhookTransportAdapter()
        payload = {"key": "value"}
        with patch.dict(os.environ, {"OPENCLAW_WEBHOOK_SECRET": "adapter-secret"}):
            for kind, value in UNREADABLE.items():
                with self.subTest(kind=kind):
                    self.assertFalse(
                        adapter.validate_auth(payload, {"X-OpenClaw-Signature": value})
                    )
            raw = json.dumps(payload, sort_keys=True, separators=(",", ":"))
            good = hmac.new(b"adapter-secret", raw.encode(), hashlib.sha256)
            self.assertTrue(
                adapter.validate_auth(
                    payload, {"X-OpenClaw-Signature": good.hexdigest()}
                )
            )

    def _evaluate(self, envelope_overrides):
        from services.connector_callback_contract import (
            CallbackActorContext,
            ConnectorCallbackContract,
        )

        contract = ConnectorCallbackContract(
            "callback-secret",
            installation_registry=MagicMock(),
            replay_guard=MagicMock(),
            replay_lifecycle=MagicMock(),
        )
        payload = {"action": "noop"}
        envelope = {
            "signature": "0" * 64,
            "timestamp": int(time.time()),
            "request_id": "req-1",
            "workspace_id": "ws-1",
            "action_type": "noop",
            "payload_hash": contract.compute_payload_hash(payload),
        }
        envelope.update(envelope_overrides)
        with patch("services.connector_callback_contract.emit_audit_event"):
            return contract.evaluate(
                platform="test",
                envelope_dict=envelope,
                payload=payload,
                actor=CallbackActorContext(),
            )

    def test_callback_rejects_unreadable_payload_hash(self):
        for kind, value in UNREADABLE.items():
            with self.subTest(kind=kind):
                decision = self._evaluate({"payload_hash": value})
                self.assertFalse(decision.ok)
                self.assertEqual(decision.decision_code, "cb_reject_payload_hash")

    def test_callback_rejects_unreadable_signature(self):
        for kind, value in UNREADABLE.items():
            with self.subTest(kind=kind):
                decision = self._evaluate({"signature": value})
                self.assertFalse(decision.ok)
                self.assertEqual(decision.decision_code, "cb_reject_signature")


class TestConnectorSites(unittest.TestCase):
    def test_bearer_profile_rejects_unreadable_tokens(self):
        from connector.security_profile import verify_bearer_token

        self.assertTrue(
            verify_bearer_token("Bearer expected", expected_token="expected").ok
        )
        for kind, value in UNREADABLE.items():
            with self.subTest(kind=kind):
                result = verify_bearer_token(
                    "Bearer " + value, expected_token="expected"
                )
                self.assertFalse(result.ok)
                self.assertEqual(result.error, "token_mismatch")

    def test_hmac_profile_rejects_unreadable_signatures(self):
        from connector.security_profile import verify_hmac_signature

        body = b"{}"
        good = hmac.new(b"profile-secret", body, hashlib.sha256).hexdigest()
        self.assertTrue(
            verify_hmac_signature(
                body, signature_header="sha256=" + good, secret="profile-secret"
            ).ok
        )
        for kind, value in UNREADABLE.items():
            with self.subTest(kind=kind):
                result = verify_hmac_signature(
                    body, signature_header=value, secret="profile-secret"
                )
                self.assertFalse(result.ok)
                self.assertEqual(result.error, "signature_mismatch")

    def test_slack_signature_rejects_unreadable_signatures(self):
        from connector.platforms.slack_webhook import verify_slack_signature

        for kind, value in UNREADABLE.items():
            with self.subTest(kind=kind):
                self.assertFalse(
                    verify_slack_signature(
                        signing_secret="slack-secret",
                        timestamp=str(int(time.time())),
                        body=b"{}",
                        signature=value,
                    )
                )

    def test_wechat_signature_rejects_unreadable_signatures(self):
        from connector.platforms.wechat_webhook import verify_wechat_signature

        for kind, value in UNREADABLE.items():
            with self.subTest(kind=kind):
                self.assertFalse(verify_wechat_signature("tok", "1", "n", value))

    def test_wechat_encrypted_mode_rejects_unreadable_msg_signature(self):
        from connector.config import ConnectorConfig
        from connector.platforms.wechat_webhook import WeChatWebhookServer

        for kind, value in UNREADABLE.items():
            with self.subTest(kind=kind):
                config = ConnectorConfig()
                config.wechat_token = "test-token"
                config.wechat_allowed_users = []
                config.wechat_app_id = "wx_test"
                config.wechat_encoding_aes_key = "k" * 43
                server = WeChatWebhookServer(config, MagicMock())
                timestamp = str(int(time.time()))
                nonce = "nonce-" + kind
                outer = "".join(sorted(["test-token", timestamp, nonce]))
                request = MagicMock()
                request.query = {
                    "signature": hashlib.sha1(outer.encode("utf-8")).hexdigest(),
                    "timestamp": timestamp,
                    "nonce": nonce,
                    "encrypt_type": "aes",
                    "msg_signature": value,
                }
                request.read = AsyncMock(
                    return_value=b"<xml><Encrypt>abc</Encrypt></xml>"
                )
                response = asyncio.run(server.handle_webhook(request))
                self.assertEqual(response.status, 401)
                self.assertIn("Invalid msg_signature", response.text)

    def test_media_token_rejects_unreadable_signatures_on_the_signature_check(self):
        from connector.config import ConnectorConfig
        from connector.media_store import MediaStore

        config = ConnectorConfig()
        config.admin_token = "media-admin"
        with tempfile.TemporaryDirectory() as tmp:
            store = MediaStore(config, storage_path=tmp)
            token = store._generate_token("a.png", "chan", int(time.time()) + 60)
            payload_hex, _signature = token.split(".")
            self.assertEqual(store._decode_token(token)[0], "a.png")
            for kind, value in UNREADABLE.items():
                with self.subTest(kind=kind):
                    # The warning proves the request reached the signature comparison and
                    # was rejected there, not swallowed by the broad decode handler.
                    with self.assertLogs("connector.media_store", level="WARNING"):
                        self.assertIsNone(
                            store._decode_token(payload_hex + "." + value)
                        )


if __name__ == "__main__":
    unittest.main()
