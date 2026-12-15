"""
Tests for Access Control Service (S14).
"""

import os
import unittest
from unittest.mock import Mock, patch

from services.access_control import (
    is_loopback,
    require_admin_token,
    require_observability_access,
    resolve_token_info,
)

# Synthetic, non-secret header values. They are built with chr() on purpose: an escape
# sequence in this source could be decoded by an editor or a tool and change the value.
# The lone surrogate is what aiohttp produces for invalid UTF-8 header bytes
# (utf-8 with surrogateescape), so it is reachable from a remote client.
UNREADABLE_TOKENS = {
    "non_ascii": "caf" + chr(0xE9),
    "lone_surrogate": "bad" + chr(0xDCFF),
}


def _remote_request(headers):
    req = Mock()
    req.remote = "192.168.1.100"
    req.headers = headers
    return req


class TestAccessControl(unittest.TestCase):

    def test_is_loopback(self):
        self.assertTrue(is_loopback("127.0.0.1"))
        self.assertTrue(is_loopback("::1"))
        self.assertTrue(is_loopback("localhost"))

        self.assertFalse(is_loopback("192.168.1.50"))
        self.assertFalse(is_loopback("10.0.0.1"))
        self.assertFalse(is_loopback("8.8.8.8"))
        self.assertFalse(is_loopback(""))

    def test_require_observability_loopback_allowed(self):
        req = Mock()
        req.remote = "127.0.0.1"
        req.headers = {}

        # S33 (Relaxed): Observability allows simple loopback for monitoring apps
        allowed, error = require_observability_access(req)
        self.assertTrue(allowed)
        self.assertIsNone(error)

    def test_require_observability_remote_denied_by_default(self):
        req = Mock()
        req.remote = "192.168.1.100"
        req.headers = {}

        with patch.dict(os.environ, {}, clear=True):
            allowed, error = require_observability_access(req)
            self.assertFalse(allowed)
            self.assertIn("Remote access denied", error)

    def test_require_observability_remote_token_success(self):
        req = Mock()
        req.remote = "192.168.1.100"
        req.headers = {"X-OpenClaw-Obs-Token": "secret123"}

        with patch.dict(os.environ, {"OPENCLAW_OBSERVABILITY_TOKEN": "secret123"}):
            allowed, error = require_observability_access(req)
            self.assertTrue(allowed)
            self.assertIsNone(error)

    def test_require_observability_remote_token_fail(self):
        req = Mock()
        req.remote = "192.168.1.100"

        with patch.dict(os.environ, {"OPENCLAW_OBSERVABILITY_TOKEN": "secret123"}):
            # Wrong token
            req.headers = {"X-OpenClaw-Obs-Token": "wrong"}
            allowed, error = require_observability_access(req)
            self.assertFalse(allowed)

            # Missing token
            req.headers = {}
            allowed, error = require_observability_access(req)
            self.assertFalse(allowed)


class TestUnreadableTokenComparison(unittest.TestCase):
    """A request-controlled token header must never raise inside the auth path."""

    def test_admin_token_configured_unreadable_header_resolves_no_identity(self):
        with patch.dict(
            os.environ, {"OPENCLAW_ADMIN_TOKEN": "admin-secret"}, clear=True
        ):
            for kind, value in UNREADABLE_TOKENS.items():
                with self.subTest(kind=kind):
                    req = _remote_request({"X-OpenClaw-Admin-Token": value})
                    self.assertIsNone(resolve_token_info(req))

    def test_observability_token_configured_unreadable_header_resolves_no_identity(
        self,
    ):
        env = {"OPENCLAW_OBSERVABILITY_TOKEN": "obs-secret"}
        with patch.dict(os.environ, env, clear=True):
            for kind, value in UNREADABLE_TOKENS.items():
                with self.subTest(kind=kind):
                    req = _remote_request({"X-OpenClaw-Obs-Token": value})
                    self.assertIsNone(resolve_token_info(req))

    def test_no_token_configured_unreadable_header_resolves_no_identity(self):
        # With nothing configured the guards must skip the comparison entirely.
        with patch.dict(os.environ, {}, clear=True):
            for kind, value in UNREADABLE_TOKENS.items():
                with self.subTest(kind=kind):
                    req = _remote_request({"X-OpenClaw-Admin-Token": value})
                    self.assertIsNone(resolve_token_info(req))

    def test_anonymous_remote_request_never_resolves_an_env_identity(self):
        # CRITICAL: the byte comparison treats two empty strings as equal, so an
        # anonymous request (no header) must be stopped by the `x and client_token`
        # guards, not by the comparison. Dropping a guard would hand env-admin to
        # every remote request while no admin token is configured.
        with patch.dict(os.environ, {}, clear=True):
            self.assertIsNone(resolve_token_info(_remote_request({})))

    def test_matching_ascii_tokens_keep_their_identity(self):
        env = {
            "OPENCLAW_ADMIN_TOKEN": "admin-secret",
            "OPENCLAW_OBSERVABILITY_TOKEN": "obs-secret",
        }
        with patch.dict(os.environ, env, clear=True):
            admin = resolve_token_info(
                _remote_request({"X-OpenClaw-Admin-Token": "admin-secret"})
            )
            self.assertEqual(admin.token_id, "env-admin")
            obs = resolve_token_info(
                _remote_request({"X-OpenClaw-Obs-Token": "obs-secret"})
            )
            self.assertEqual(obs.token_id, "env-obs")
            wrong = resolve_token_info(
                _remote_request({"X-OpenClaw-Admin-Token": "admin-secreT"})
            )
            self.assertIsNone(wrong)

    def test_require_helpers_reject_unreadable_headers(self):
        env = {
            "OPENCLAW_ADMIN_TOKEN": "admin-secret",
            "OPENCLAW_OBSERVABILITY_TOKEN": "obs-secret",
        }
        with patch.dict(os.environ, env, clear=True):
            for kind, value in UNREADABLE_TOKENS.items():
                with self.subTest(kind=kind):
                    allowed, error = require_admin_token(
                        _remote_request({"X-OpenClaw-Admin-Token": value})
                    )
                    self.assertFalse(allowed)
                    self.assertEqual(error, "Invalid admin token.")
                    allowed, error = require_observability_access(
                        _remote_request({"X-OpenClaw-Obs-Token": value})
                    )
                    self.assertFalse(allowed)
                    self.assertEqual(error, "Invalid or missing observability token.")


if __name__ == "__main__":
    unittest.main()
