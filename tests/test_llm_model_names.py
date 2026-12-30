"""
A model name reaches the server as typed, unless it is a short name of its
provider.
"""

from __future__ import annotations

import unittest
from datetime import date
from unittest.mock import patch

from services import llm_client as llm_client_module
from services.plugins.builtin.model_alias import model_alias_plugin
from services.providers.catalog import (
    MODEL_ALIASES,
    PROVIDER_CATALOG,
    build_model_notice,
    find_model_retirement,
    normalize_model_id,
    resolve_model_with_trace,
)

EXPECTED_ALIASES = {
    "anthropic": {
        "opus": "claude-opus-5-6",
        "sonnet": "claude-sonnet-5-6",
        "haiku": "claude-haiku-5-5",
    },
    # The names the proxy documents.
    "antigravity_proxy": {
        "opus": "claude-opus-5-5",
        "sonnet": "claude-sonnet-5-5",
        "haiku": "claude-haiku-5-5",
    },
    "gemini": {"gemini": "gemini-3.8-flash"},
}

REMOVED = ("gpt4", "gpt35", "gpt-3.5", "claude3", "gemini15", "llama3")

TYPED = (
    "Qwen2.5-VL-7B-Instruct",
    "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    "gpt-4o",
    "llama3",
)


class TestAliases(unittest.TestCase):
    def test_they_are_per_provider_and_without_a_version(self):
        self.assertEqual(MODEL_ALIASES, EXPECTED_ALIASES)

    def test_an_alias_is_found_in_any_case(self):
        for provider, aliases in EXPECTED_ALIASES.items():
            for alias, model in aliases.items():
                with self.subTest(provider=provider, alias=alias):
                    self.assertEqual(
                        normalize_model_id(f" {alias.upper()} ", provider), model
                    )

    def test_a_provider_alias_works_like_its_provider(self):
        self.assertEqual(normalize_model_id("sonnet", "claude"), "claude-sonnet-5-6")

    def test_an_alias_of_one_provider_is_a_plain_name_at_another(self):
        for provider in PROVIDER_CATALOG:
            for alias in ("opus", "sonnet", "haiku", "gemini"):
                if alias in EXPECTED_ALIASES.get(provider, {}):
                    continue
                with self.subTest(provider=provider, alias=alias):
                    self.assertEqual(normalize_model_id(alias, provider), alias)

    def test_every_other_name_stays_as_typed(self):
        for provider in ("", *PROVIDER_CATALOG):
            for model in (*TYPED, *REMOVED):
                with self.subTest(provider=provider, model=model):
                    self.assertEqual(normalize_model_id(f" {model} ", provider), model)

    def test_no_alias_points_to_a_retiring_model(self):
        for provider, aliases in MODEL_ALIASES.items():
            for alias, model in aliases.items():
                with self.subTest(provider=provider, alias=alias):
                    self.assertIsNone(find_model_retirement(provider, model))

    def test_the_trace_shows_an_alias_of_the_provider(self):
        model, trace = resolve_model_with_trace("Opus", "anthropic")
        self.assertEqual(model, "claude-opus-5-6")
        self.assertTrue(any("ALIAS" in line for line in trace))
        self.assertEqual(resolve_model_with_trace("Opus")[0], "Opus")


class TestRetiredNamesAreStillReported(unittest.TestCase):
    def test_a_saved_removed_alias(self):
        for provider, alias, model in (
            ("openai", "gpt4", "gpt-4"),
            ("openai", "GPT35", "gpt-3.5-turbo"),
            ("openai", "gpt-3.5", "gpt-3.5-turbo"),
            ("anthropic", "claude3", "claude-3-opus-20240229"),
            ("gemini", "gemini15", "gemini-1.5-pro"),
        ):
            with self.subTest(alias=alias):
                self.assertIsNotNone(find_model_retirement(provider, alias))
                self.assertEqual(
                    find_model_retirement(provider, alias),
                    find_model_retirement(provider, model),
                )

    def test_the_documented_latest_name_of_a_retired_claude_model(self):
        self.assertEqual(
            find_model_retirement("anthropic", "claude-3-5-haiku-latest").date,
            "2026-02-19",
        )


async def _resolve_with_the_alias_plugin(_hook, context, model):
    """Stand in for the registry, which a unit test does not populate."""
    return await model_alias_plugin.resolve_model(context, model)


class TestNamesThroughTheClient(unittest.TestCase):
    def client_model(self, provider, model):
        with (
            patch.object(
                llm_client_module.plugin_manager,
                "execute_first",
                _resolve_with_the_alias_plugin,
            ),
            patch.object(
                llm_client_module,
                "get_effective_llm_config",
                return_value=({}, {}),
            ),
            patch.object(
                llm_client_module, "get_api_key_for_provider", return_value="k"
            ),
        ):
            return llm_client_module.LLMClient(provider=provider, model=model).model

    def test_a_typed_name_keeps_its_case(self):
        for provider, model in (
            ("custom", "Qwen2.5-VL-7B-Instruct"),
            ("ollama", "llama3"),
            ("lmstudio", "Meta-Llama-3-8B-Instruct-GGUF"),
            ("openrouter", "sonnet"),
        ):
            with self.subTest(provider=provider):
                self.assertEqual(self.client_model(provider, model), model)

    def test_an_alias_of_the_provider_is_resolved(self):
        self.assertEqual(self.client_model("anthropic", "Sonnet"), "claude-sonnet-5-6")


class TestNamesInTheRequest(unittest.TestCase):
    def sent_model(self, provider, model):
        """Return the model named in the request a client would send."""
        seen = []

        def transport(**kwargs):
            seen.append(kwargs["json_body"]["model"])
            return {"choices": [{"message": {"content": "OK"}}]}

        with (
            patch.object(
                llm_client_module,
                "get_effective_llm_config",
                return_value=({}, {}),
            ),
            patch.object(
                llm_client_module, "get_api_key_for_provider", return_value="k"
            ),
            patch(
                "services.providers.openai_compat.safe_request_json",
                side_effect=transport,
            ),
        ):
            client = llm_client_module.LLMClient(provider=provider, model=model)
            client._execute_request("s", "u", None, "image/png", 0.7, 16)
        return seen[0]

    def test_a_removed_alias_is_sent_as_typed_and_reported(self):
        self.assertEqual(self.sent_model("openai", "gpt4"), "gpt4")
        notice = build_model_notice("openai", "gpt4", "", date(2026, 12, 30))
        self.assertEqual(notice["code"], "llm_model_retired")

    def test_llama3_reaches_ollama_as_typed_without_a_notice(self):
        self.assertEqual(self.sent_model("ollama", "llama3"), "llama3")
        self.assertIsNone(find_model_retirement("ollama", "llama3"))


if __name__ == "__main__":
    unittest.main()
