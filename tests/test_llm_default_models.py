"""
Every default model is current, and fits the request that is built for it.
"""

from __future__ import annotations

import unittest

from connector.llm_client import LLMClient as ConnectorLLMClient
from services.providers.catalog import (
    DEFAULT_MODEL_BY_PROVIDER,
    PROVIDER_CATALOG,
    normalize_model_id,
)
from services.providers.request_profile import resolve_request_profile
from services.runtime_config_policy import DEFAULTS
from services.settings_schema import get_schema_map

# Shut down, or announced to shut down, by their provider.
RETIRED = (
    "gpt-4o",
    "gpt-4o-mini",
    "claude-sonnet-4-20250514",
    "anthropic/claude-sonnet-4-20250514",
    "gemini-2.0-flash",
    "llama-3.3-70b-versatile",
    "deepseek-chat",
    "grok-3",
    "claude-3-opus-20240229",
    "claude-3-sonnet-20240229",
    "claude-3-haiku-20240307",
    "gemini-pro",
)

EXPECTED_DEFAULTS = {
    "openai": "gpt-6-luna",
    "anthropic": "claude-sonnet-5-6",
    "openrouter": "anthropic/claude-sonnet-5.6",
    "gemini": "gemini-3.8-flash",
    "groq": "openai/gpt-oss-120b",
    "deepseek": "deepseek-flash",
    "xai": "grok-4.3",
    "ollama": "llama3.2",
    "lmstudio": "default",
    "antigravity_proxy": "claude-sonnet-5-5",
    "custom": "default",
}


def _profile(provider: str):
    info = PROVIDER_CATALOG[provider]
    return resolve_request_profile(
        info.base_url, DEFAULT_MODEL_BY_PROVIDER[provider], info.api_type
    )


class TestDefaultModels(unittest.TestCase):
    def test_defaults_are_the_current_models(self):
        self.assertEqual(DEFAULT_MODEL_BY_PROVIDER, EXPECTED_DEFAULTS)

    def test_no_default_is_retired(self):
        for provider, model in DEFAULT_MODEL_BY_PROVIDER.items():
            with self.subTest(provider=provider):
                self.assertNotIn(model, RETIRED)

    def test_the_configuration_default_follows_the_openai_default(self):
        self.assertEqual(DEFAULTS["llm"]["model"], EXPECTED_DEFAULTS["openai"])
        self.assertEqual(
            get_schema_map()["model"]["default"], EXPECTED_DEFAULTS["openai"]
        )

    def test_each_default_has_the_request_rules_it_needs(self):
        openai = _profile("openai")
        self.assertEqual(openai.token_field, "max_completion_tokens")
        self.assertEqual(openai.extra_fields(), {"reasoning_effort": "none"})

        anthropic = _profile("anthropic")
        self.assertFalse(anthropic.send_temperature)
        self.assertEqual(anthropic.extra_fields(), {"output_config": {"effort": "low"}})
        self.assertFalse(_profile("antigravity_proxy").send_temperature)

        for provider, extra in (
            ("gemini", {"reasoning_effort": "low"}),
            ("groq", {"reasoning_effort": "low"}),
            ("deepseek", {"thinking": {"type": "disabled"}}),
            ("xai", {"reasoning_effort": "none"}),
        ):
            with self.subTest(provider=provider):
                self.assertEqual(_profile(provider).extra_fields(), extra)


class TestUnversionedAliases(unittest.TestCase):
    def test_they_point_to_current_models(self):
        for alias, model in (
            ("opus", "claude-opus-5-6"),
            ("sonnet", "claude-sonnet-5-6"),
            ("haiku", "claude-haiku-5-5"),
            ("gemini", "gemini-3.8-flash"),
        ):
            with self.subTest(alias=alias):
                self.assertEqual(normalize_model_id(alias), model)


class TestConnectorHasNoDirectProviderPath(unittest.TestCase):
    def test_the_unused_fallback_is_gone(self):
        # The connector talks to the backend only, so a provider key never
        # meets a base URL that the connector picked itself.
        for name in ("_fallback_chat", "_get_default_base_url"):
            with self.subTest(name=name):
                self.assertFalse(hasattr(ConnectorLLMClient, name))


if __name__ == "__main__":
    unittest.main()
