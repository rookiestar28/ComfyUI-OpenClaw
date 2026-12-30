"""
A model that its provider retires is announced to the user, never replaced.

No test here depends on the day it runs: the tense of a notice is checked with a
date passed in, and the request path uses a model that has already ended.
"""

from __future__ import annotations

import unittest
from contextlib import nullcontext
from datetime import date
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from api import config as config_api
from services import llm_client as llm_client_module
from services.providers.catalog import (
    DEFAULT_MODEL_BY_PROVIDER,
    MODEL_RETIREMENTS,
    PROVIDER_CATALOG,
    build_model_notice,
    find_model_retirement,
    resolve_model_with_trace,
)


def _retirement(provider, model, base_url=""):
    entry = find_model_retirement(provider, model, base_url)
    return None if entry is None else (entry.date, entry.replacement)


class TestRetirementTable(unittest.TestCase):
    def test_no_default_model_is_retiring(self):
        for provider, model in DEFAULT_MODEL_BY_PROVIDER.items():
            with self.subTest(provider=provider):
                self.assertIsNone(find_model_retirement(provider, model))

    def test_every_replacement_is_a_model_that_is_not_retiring(self):
        self.assertTrue(MODEL_RETIREMENTS)
        for provider, models in MODEL_RETIREMENTS.items():
            self.assertIn(provider, PROVIDER_CATALOG)
            for model, entry in models.items():
                with self.subTest(provider=provider, model=model):
                    self.assertIsNone(
                        find_model_retirement(provider, entry.replacement)
                    )
                    self.assertEqual(model, model.strip().lower())
                    self.assertEqual(
                        date.fromisoformat(entry.date).isoformat(), entry.date
                    )

    def test_the_former_defaults_are_listed(self):
        for provider, model, day in (
            ("openai", "gpt-4o", "2027-01-14"),
            ("openai", "gpt-4o-mini", "2027-01-14"),
            ("anthropic", "claude-sonnet-4-20250514", "2026-06-15"),
            ("gemini", "gemini-2.0-flash", "2026-06-01"),
            ("groq", "llama-3.3-70b-versatile", "2026-08-16"),
            ("deepseek", "deepseek-chat", "2026-07-24"),
            ("deepseek", "deepseek-reasoner", "2026-07-24"),
            ("xai", "grok-3", "2026-05-15"),
        ):
            with self.subTest(model=model):
                self.assertEqual(find_model_retirement(provider, model).date, day)

    def test_models_that_users_saved_are_listed(self):
        for provider, model in (
            ("openai", "gpt-4.1"),
            ("openai", "gpt-4.1-mini"),
            ("openai", "gpt-5-mini"),
            ("openai", "o4-mini"),
            ("openai", "gpt-3.5-turbo"),
            ("anthropic", "claude-sonnet-4-5-20250929"),
            ("anthropic", "claude-opus-4-5-20251101"),
            ("anthropic", "claude-3-opus-20240229"),
            ("gemini", "gemini-pro"),
            ("gemini", "gemini-1.5-pro"),
        ):
            with self.subTest(model=model):
                self.assertIsNotNone(find_model_retirement(provider, model))


class TestModelNameMatching(unittest.TestCase):
    def test_a_name_is_never_matched_by_a_prefix(self):
        for provider, model in (
            ("openai", "gpt-5.4"),
            ("openai", "gpt-5.4-mini"),
            ("openai", "gpt-5.4-2026-03-05"),
            ("openai", "gpt-4o-mini-tts"),
            ("openai", "gpt-4.1-preview-x"),
            ("openai", "o3-pro"),
            ("openai", "gpt-6-luna"),
            ("anthropic", "claude-sonnet-4-6"),
            ("anthropic", "claude-sonnet-5-5"),
            ("anthropic", "claude-opus-4-8"),
            ("anthropic", "claude-haiku-4-5"),
            ("anthropic", "claude-sonnet-4-5-20990101"),
            ("anthropic", "claude"),
        ):
            with self.subTest(model=model):
                self.assertIsNone(find_model_retirement(provider, model))

    def test_neighbours_keep_their_own_entry(self):
        self.assertEqual(_retirement("openai", "gpt-5")[0], "2026-12-11")
        self.assertEqual(_retirement("openai", "gpt-5.1")[0], "2027-04-01")
        self.assertEqual(_retirement("openai", "gpt-4")[0], "2026-10-23")
        self.assertEqual(_retirement("openai", "gpt-4.1")[0], "2027-01-14")

    def test_a_dated_snapshot_matches_its_model(self):
        self.assertEqual(
            _retirement("openai", "gpt-4o-mini-2024-07-18"),
            _retirement("openai", "gpt-4o-mini"),
        )
        self.assertEqual(
            _retirement("openai", "gpt-4-0613"), _retirement("openai", "gpt-4")
        )

    def test_a_snapshot_with_its_own_date_keeps_it(self):
        self.assertEqual(_retirement("openai", "gpt-4o-2024-05-13")[0], "2026-10-23")
        self.assertEqual(_retirement("openai", "gpt-3.5-turbo-1106")[0], "2026-09-28")

    def test_a_claude_name_without_its_date_matches(self):
        for short, dated in (
            ("claude-sonnet-4-5", "claude-sonnet-4-5-20250929"),
            ("claude-opus-4", "claude-opus-4-20250514"),
            ("claude-opus-4-1", "claude-opus-4-1-20250805"),
            ("claude-3-5-sonnet", "claude-3-5-sonnet-20241022"),
        ):
            with self.subTest(model=short):
                self.assertEqual(
                    _retirement("anthropic", short), _retirement("anthropic", dated)
                )

    def test_case_prefix_and_alias_do_not_hide_a_model(self):
        self.assertIsNotNone(find_model_retirement("openai", " GPT-4o "))
        self.assertIsNotNone(find_model_retirement("gemini", "models/gemini-2.0-flash"))
        self.assertEqual(_retirement("openai", "gpt4"), _retirement("openai", "gpt-4"))


class TestOwnHostOnly(unittest.TestCase):
    def test_the_provider_host_is_checked(self):
        for base_url in ("", "https://api.openai.com/v1", "https://API.OPENAI.COM/v1/"):
            with self.subTest(base_url=base_url):
                self.assertIsNotNone(
                    find_model_retirement("openai", "gpt-3.5-turbo", base_url)
                )

    def test_another_server_gets_no_notice(self):
        # A private server may well serve a model under this name.
        for provider, base_url in (
            ("openai", "http://192.168.1.20:8000/v1"),
            ("openai", "https://api.openai.com.example.net/v1"),
            ("custom", "http://127.0.0.1:8000/v1"),
            ("lmstudio", ""),
        ):
            with self.subTest(provider=provider, base_url=base_url):
                self.assertIsNone(
                    find_model_retirement(provider, "gpt-3.5-turbo", base_url)
                )


class TestNoticeTense(unittest.TestCase):
    def _notice(self, today):
        return build_model_notice("openai", "gpt-4o", "", today)

    def test_before_the_date_the_model_is_retiring(self):
        self.assertEqual(
            self._notice(date(2027, 1, 13)),
            {
                "code": "llm_model_retiring",
                "date": "2027-01-14",
                "replacement": "gpt-6-luna",
            },
        )

    def test_from_the_date_it_is_retired(self):
        for today in (date(2027, 1, 14), date(2027, 6, 1)):
            with self.subTest(today=today):
                self.assertEqual(self._notice(today)["code"], "llm_model_retired")

    def test_a_current_model_has_no_notice(self):
        self.assertIsNone(
            build_model_notice("openai", "gpt-6-luna", "", date(2027, 1, 14))
        )


class TestResolutionTrace(unittest.TestCase):
    def test_the_trace_warns_and_keeps_the_model(self):
        model, trace = resolve_model_with_trace("deepseek-reasoner")
        self.assertEqual(model, "deepseek-reasoner")
        self.assertTrue(
            any("DEPRECATED" in line and "deepseek-flash" in line for line in trace)
        )


class TestClientWarning(unittest.TestCase):
    def setUp(self):
        llm_client_module.LLMClient._model_retirement_warning_emitted.clear()

    def _send(self, model, times=1, base_url="https://api.openai.com/v1"):
        with (
            patch.object(
                llm_client_module,
                "get_effective_llm_config",
                return_value=({}, {}),
            ),
            patch.object(
                llm_client_module, "get_api_key_for_provider", return_value="k"
            ),
        ):
            client = llm_client_module.LLMClient(
                provider="openai", model=model, base_url=base_url
            )
        with (
            patch.object(
                client, "_complete_openai_compat", return_value={"text": "ok"}
            ),
            patch.object(llm_client_module.logger, "warning") as warning,
        ):
            for _ in range(times):
                client._execute_request("s", "u", None, "image/png", 0.7, 16)
        return client, [call.args for call in warning.call_args_list]

    def test_one_warning_per_model_and_the_model_is_not_changed(self):
        client, warnings = self._send("gpt-3.5-turbo", times=3)
        self.assertEqual(client.model, "gpt-3.5-turbo")
        self.assertEqual(len(warnings), 1)
        message = warnings[0][0] % warnings[0][1:]
        for part in ("gpt-3.5-turbo", "was shut down", "2026-10-23", "gpt-5.6-terra"):
            self.assertIn(part, message)

    def test_no_warning_for_a_current_model_or_another_server(self):
        self.assertEqual(self._send("gpt-6-luna")[1], [])
        self.assertEqual(
            self._send("gpt-3.5-turbo", base_url="http://127.0.0.1:8000/v1")[1], []
        )


class TestConfigResponse(unittest.IsolatedAsyncioTestCase):
    async def _config(self, effective):
        web = MagicMock()
        web.json_response.side_effect = lambda body, status=200: body
        tenant = SimpleNamespace(tenant_id="default")
        with (
            patch.object(config_api, "web", web),
            patch.object(
                config_api, "require_observability_access", return_value=(True, None)
            ),
            patch.object(config_api, "check_rate_limit", return_value=True),
            patch.object(
                config_api, "resolve_token_info", return_value=SimpleNamespace()
            ),
            patch.object(
                config_api, "request_tenant_scope", return_value=nullcontext(tenant)
            ),
            patch.object(
                config_api, "get_effective_config", return_value=(effective, {})
            ),
        ):
            return await config_api.config_get_handler(MagicMock())

    async def test_it_carries_the_notice_of_the_configured_model(self):
        body = await self._config(
            {"provider": "openai", "model": "gpt-3.5-turbo", "base_url": ""}
        )
        self.assertEqual(
            body["model_notice"],
            {
                "code": "llm_model_retired",
                "date": "2026-10-23",
                "replacement": "gpt-5.6-terra",
            },
        )
        self.assertEqual(body["config"]["model"], "gpt-3.5-turbo")

    async def test_it_is_empty_for_a_current_model(self):
        body = await self._config(
            {"provider": "openai", "model": "gpt-6-luna", "base_url": ""}
        )
        self.assertIsNone(body["model_notice"])


if __name__ == "__main__":
    unittest.main()
