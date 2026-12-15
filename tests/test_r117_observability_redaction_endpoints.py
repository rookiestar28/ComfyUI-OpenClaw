"""
R117 -- Observability Redaction Endpoint Tests.
"""

import logging
import os
import sys
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

mock_aiohttp = MagicMock()
mock_web = MagicMock()
mock_aiohttp.web = mock_web

with patch.dict(sys.modules, {"aiohttp": mock_aiohttp, "aiohttp.web": mock_web}):
    import api.config
    import api.routes
    import services.redaction


class TestR117ObservabilityRedactionEndpoints(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        mock_web.reset_mock()
        mock_aiohttp.reset_mock()

    async def test_logs_tail_redaction(self):
        mock_request = MagicMock()
        mock_request.query = {}

        with (
            patch.object(api.routes, "web", mock_web),
            patch.object(
                api.routes,
                "_ensure_observability_deps_ready",
                return_value=(True, None),
            ),
            patch.object(api.routes, "require_admin_token", return_value=(True, None)),
            patch.object(api.routes, "check_rate_limit", return_value=True),
            patch.object(api.routes, "tail_log") as mock_tail_log,
        ):
            real_redact = services.redaction.redact_text
            mock_tail_log.return_value = [
                "INFO: Starting up",
                "DEBUG: Slack bot token: xoxb-1234-5678-abcdef",
                "DEBUG: App token: xapp-9876-5432-fedcba",
                "INFO: Ready",
            ]

            with patch.object(api.routes, "redact_text", side_effect=real_redact):
                await api.routes.logs_tail_handler(mock_request)

            mock_web.json_response.assert_called_once()
            args, _ = mock_web.json_response.call_args
            response_data = args[0]
            self.assertTrue(
                response_data.get("ok"), f"Response failed: {response_data}"
            )

            content = response_data.get("content", [])
            self.assertTrue(
                any("Slack bot token: ***REDACTED***" in line for line in content),
                f"xoxb token not redacted. Got: {content}",
            )
            self.assertFalse(any("xoxb-" in line for line in content), "xoxb leaked")
            self.assertTrue(
                any("App token: ***REDACTED***" in line for line in content),
                "xapp token not redacted",
            )
            self.assertFalse(any("xapp-" in line for line in content), "xapp leaked")

    async def test_trace_handler_redaction(self):
        mock_request = MagicMock()
        mock_request.match_info = {"prompt_id": "test-prompt-id"}

        with (
            patch.object(api.routes, "web", mock_web),
            patch.object(
                api.routes,
                "_ensure_observability_deps_ready",
                return_value=(True, None),
            ),
            patch.object(api.routes, "require_admin_token", return_value=(True, None)),
            patch.object(api.routes, "trace_store") as mock_trace_store,
        ):
            mock_record = MagicMock()
            mock_record.to_dict.return_value = {
                "prompt_id": "test-prompt-id",
                "events": [
                    {
                        "type": "tool_input",
                        "data": {
                            "command": "search",
                            "query": "secret project",
                            "meta": {"slack_token": "xoxp-user-token-leak"},
                        },
                    }
                ],
            }
            mock_trace_store.get.return_value = mock_record

            await api.routes.trace_handler(mock_request)

            mock_web.json_response.assert_called_once()
            args, _ = mock_web.json_response.call_args
            response_data = args[0]
            self.assertTrue(
                response_data.get("ok"), f"Response failed: {response_data}"
            )

            trace = response_data.get("trace", {})
            events = trace.get("events", [])
            tool_input = events[0]["data"]
            self.assertEqual(tool_input["meta"]["slack_token"], "***REDACTED***")

    async def test_config_handler_redaction_check(self):
        mock_request = MagicMock()

        with (
            patch.object(api.config, "web", mock_web),
            patch.object(
                api.config, "require_observability_access", return_value=(True, None)
            ),
            patch.object(api.config, "check_rate_limit", return_value=True),
            patch.object(api.config, "get_effective_config") as mock_get_config,
            patch.object(api.config, "get_settings_schema", return_value=None),
        ):
            mock_get_config.return_value = (
                {
                    "provider": "slack",
                    "base_url": "https://slack.com/api/",
                    "some_field": "xoxr-refresh-token-leak",
                },
                {},
            )
            await api.config.config_get_handler(mock_request)

            args, _ = mock_web.json_response.call_args
            response_config = args[0].get("config", {})
            self.assertEqual(
                response_config.get("some_field"), "xoxr-refresh-token-leak"
            )


class _ListHandler(logging.Handler):
    def __init__(self):
        super().__init__(logging.WARNING)
        self.messages = []

    def emit(self, record):
        self.messages.append(record.getMessage())


class TestLogsTailFailureBoundary(unittest.IsolatedAsyncioTestCase):
    """The log-tail failure path must not let exception text cross the boundary."""

    LEAKY_TEXT = "C:/private/state/audit.log: permission denied token=abc123"
    LEAKY_FRAGMENTS = ("private", "permission denied", "abc123", "audit.log")
    LOGGER_NAME = "ComfyUI-OpenClaw"

    async def asyncSetUp(self):
        mock_web.reset_mock()
        mock_aiohttp.reset_mock()

    def _request(self):
        request = MagicMock()
        request.query = {}
        return request

    def _routes(self, *, tail_log, admin=(True, None), deps_ready=(True, None)):
        return (
            patch.object(api.routes, "web", mock_web),
            patch.object(
                api.routes, "_ensure_observability_deps_ready", return_value=deps_ready
            ),
            patch.object(api.routes, "require_admin_token", return_value=admin),
            patch.object(api.routes, "check_rate_limit", return_value=True),
            patch.object(api.routes, "tail_log", tail_log),
        )

    def _collect_log_messages(self):
        """Collect warning messages without asserting on them (keeps each RED apart)."""
        handler = _ListHandler()
        target = logging.getLogger(self.LOGGER_NAME)
        target.addHandler(handler)
        self.addCleanup(target.removeHandler, handler)
        return handler.messages

    async def _run_failing_tail(self, error_type):
        mock_web.reset_mock()
        patches = self._routes(
            tail_log=MagicMock(side_effect=error_type(self.LEAKY_TEXT))
        )
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            await api.routes.logs_tail_handler(self._request())
        mock_web.json_response.assert_called_once()
        return mock_web.json_response.call_args

    async def test_failure_body_carries_only_a_stable_code(self):
        for error_type in (OSError, ValueError, RuntimeError):
            with self.subTest(error_type=error_type.__name__):
                args, kwargs = await self._run_failing_tail(error_type)
                self.assertEqual(args[0], {"ok": False, "error": "logs_tail_failed"})
                self.assertEqual(kwargs.get("status"), 500)
                for fragment in self.LEAKY_FRAGMENTS:
                    self.assertNotIn(fragment, repr(args[0]))

    async def test_failure_log_carries_the_type_name_and_never_the_text(self):
        messages = self._collect_log_messages()
        for error_type in (OSError, ValueError, RuntimeError):
            with self.subTest(error_type=error_type.__name__):
                del messages[:]
                await self._run_failing_tail(error_type)
                rendered = " ".join(messages)
                self.assertIn("logs.tail_failed", rendered)
                self.assertIn(error_type.__name__, rendered)
                for fragment in self.LEAKY_FRAGMENTS:
                    self.assertNotIn(fragment, rendered)

    async def test_admin_gate_still_refuses_before_any_log_access(self):
        tail_log = MagicMock(side_effect=OSError(self.LEAKY_TEXT))
        patches = self._routes(tail_log=tail_log, admin=(False, "admin-required-test"))
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            await api.routes.logs_tail_handler(self._request())

        tail_log.assert_not_called()
        args, kwargs = mock_web.json_response.call_args
        self.assertEqual(args[0], {"ok": False, "error": "admin-required-test"})
        self.assertEqual(kwargs.get("status"), 403)

    async def test_initialisation_failure_message_is_a_fixed_text(self):
        # The init error is built from a fixed list of dependency names and never from
        # exception text, so it is intentionally left unchanged.
        fixed = "Backend not fully initialized (missing route dependencies: tail_log)."
        tail_log = MagicMock()
        patches = self._routes(tail_log=tail_log, deps_ready=(False, fixed))
        with patches[0], patches[1], patches[2], patches[3], patches[4]:
            await api.routes.logs_tail_handler(self._request())

        tail_log.assert_not_called()
        args, kwargs = mock_web.json_response.call_args
        self.assertEqual(args[0], {"ok": False, "error": fixed})
        self.assertEqual(kwargs.get("status"), 500)


if __name__ == "__main__":
    unittest.main()
