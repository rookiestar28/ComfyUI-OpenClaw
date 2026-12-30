"""
The headers a provider adapter sets must reach the server.

These tests look at the request below the outbound header filter. A test that
replaces `safe_request_json` cannot see a header that the filter drops.
"""

from __future__ import annotations

import json
import unittest
from unittest.mock import patch

from services import safe_io
from services.providers import anthropic, openai_compat

MESSAGES = [{"role": "user", "content": "hi"}]


class _Response:
    def __init__(self, body):
        self._body = json.dumps(body).encode("utf-8")

    def getcode(self):
        return 200

    def read(self, _limit=-1):
        return self._body

    def close(self):
        pass


class _Opener:
    def __init__(self, body):
        self.body = body
        self.requests = []

    def open(self, request, timeout=None):
        self.requests.append(request)
        return _Response(self.body)


def _sent_headers(call, body):
    """Return the headers of the one request that `call` puts on the wire."""
    opener = _Opener(body)
    with (
        patch.object(
            safe_io,
            "validate_outbound_url",
            return_value=("https", "example.com", 443, ["203.0.113.1"]),
        ),
        patch.object(safe_io, "_build_pinned_opener", return_value=opener),
    ):
        call()
    (request,) = opener.requests
    return {name.lower(): value for name, value in request.header_items()}


class TestAdapterHeadersReachTheServer(unittest.TestCase):
    def test_anthropic(self):
        headers = _sent_headers(
            lambda: anthropic.make_request(
                "https://api.anthropic.com", "test-key", MESSAGES, "claude-sonnet-5-6"
            ),
            {"content": [{"type": "text", "text": "ok"}]},
        )
        # The API answers 400 without the version header.
        self.assertEqual(
            headers.get("anthropic-version"), anthropic.ANTHROPIC_API_VERSION
        )
        self.assertEqual(headers.get("x-api-key"), "test-key")
        self.assertEqual(headers.get("content-type"), "application/json")

    def test_openai_compatible(self):
        headers = _sent_headers(
            lambda: openai_compat.make_request(
                "https://api.openai.com/v1", "test-key", MESSAGES, "gpt-6-luna"
            ),
            {"choices": [{"message": {"content": "ok"}}]},
        )
        self.assertEqual(headers.get("authorization"), "Bearer test-key")
        self.assertEqual(headers.get("content-type"), "application/json")


class TestOtherHeadersAreStillDropped(unittest.TestCase):
    def test_a_header_outside_the_allowlist(self):
        dropped = {"Cookie": "a=b", "Host": "other.example", "Anthropic-Beta": "x"}
        headers = _sent_headers(
            lambda: safe_io.safe_request_json(
                "POST", "https://example.com/", {}, headers=dropped
            ),
            {},
        )
        for name in dropped:
            with self.subTest(header=name):
                self.assertNotIn(name.lower(), headers)


if __name__ == "__main__":
    unittest.main()
