"""
A model name is sent only to the provider it belongs to.

Without a model of its own, a provider gets its catalog default.
"""

from __future__ import annotations

import os
import unittest
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from api import config as config_api
from services import runtime_config
from services.failover import get_failover_candidates
from services.llm_client import LLMClient
from services.providers.catalog import DEFAULT_MODEL_BY_PROVIDER
from services.runtime_config_policy import DEFAULTS
from services.settings_schema import get_schema_map
from tests.test_llm_base_url_ownership import _ConfigCase

GROQ_DEFAULT = DEFAULT_MODEL_BY_PROVIDER["groq"]
SAVED = {"provider": "openai", "model": "saved-model", "fallback_models": ["saved-b"]}


class TestModelOfTheEffectiveProvider(_ConfigCase):
    def model(self, **kwargs):
        effective, sources = runtime_config.get_effective_config(**kwargs)
        return effective["model"], sources["model"]

    def fallbacks(self):
        return runtime_config.get_effective_config()[0]["fallback_models"]

    def test_no_model_means_the_provider_default(self):
        # Nothing saved: the provider is openai.
        self.assertEqual(self.model(), ("gpt-6-luna", "default"))
        for provider, model in DEFAULT_MODEL_BY_PROVIDER.items():
            with self.subTest(provider=provider):
                self.save({"provider": provider})
                self.assertEqual(self.model(), (model, "default"))

    def test_the_configuration_default_is_empty(self):
        self.assertEqual(DEFAULTS["llm"]["model"], "")
        self.assertEqual(get_schema_map()["model"]["default"], "")

    def test_an_emptied_model_can_be_saved(self):
        ok, errors = runtime_config.update_config({"provider": "groq", "model": ""})
        self.assertTrue(ok, errors)
        self.assertEqual(self.model(), (GROQ_DEFAULT, "default"))

    def test_a_saved_model_stays_with_its_provider(self):
        self.save(SAVED)
        self.assertEqual(self.model(), ("saved-model", "persisted"))
        self.assertEqual(self.fallbacks(), ["saved-b"])

    def test_another_provider_does_not_inherit_it(self):
        self.save(SAVED)
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        self.assertEqual(self.model(), (GROQ_DEFAULT, "default"))
        self.assertEqual(self.fallbacks(), [])

    def test_a_model_from_the_environment_wins(self):
        self.save(SAVED)
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        os.environ["OPENCLAW_LLM_MODEL"] = "env-model"
        self.assertEqual(self.model(), ("env-model", "env"))

    def test_a_layer_without_a_provider_keeps_its_model(self):
        self.save({"model": "saved-model"})
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        self.assertEqual(self.model(), ("saved-model", "persisted"))

    def test_each_tenant_has_its_own_model(self):
        os.environ["OPENCLAW_MULTI_TENANT_ENABLED"] = "1"
        self.save(tenants={"one": {"llm": SAVED}})
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        self.assertEqual(self.model(tenant_id="one"), (GROQ_DEFAULT, "default"))


class TestProviderOnlyUpdate(_ConfigCase):
    def test_the_old_models_leave_with_the_old_provider(self):
        self.save(SAVED)
        ok, errors = runtime_config.update_config({"provider": "groq"})
        self.assertTrue(ok, errors)
        effective, sources = runtime_config.get_effective_config()
        self.assertEqual(
            (effective["model"], sources["model"]), (GROQ_DEFAULT, "default")
        )
        self.assertEqual(effective["fallback_models"], [])

    def test_naming_both_keeps_the_new_model(self):
        self.save(SAVED)
        ok, errors = runtime_config.update_config(
            {"provider": "groq", "model": "chosen"}
        )
        self.assertTrue(ok, errors)
        self.assertEqual(runtime_config.get_effective_config()[0]["model"], "chosen")


class TestClientModels(_ConfigCase):
    def test_a_client_for_another_provider_gets_that_default(self):
        self.save(SAVED)
        client = LLMClient(provider="groq")
        self.assertEqual(client.model, GROQ_DEFAULT)
        self.assertEqual(
            [model for _, model, _ in client._get_failover_candidates()],
            [GROQ_DEFAULT],
        )

    def test_the_configured_provider_keeps_its_fallback_models(self):
        self.save(SAVED)
        self.assertEqual(
            [model for _, model, _ in LLMClient()._get_failover_candidates()],
            ["saved-model", "saved-b"],
        )

    def test_a_fallback_provider_gets_its_own_default(self):
        self.save(
            {
                "provider": "openai",
                "model": "saved-model",
                "fallback_providers": ["groq", "anthropic"],
            }
        )
        self.assertEqual(
            [
                (provider, model)
                for provider, model, _ in LLMClient()._get_failover_candidates()
            ],
            [
                ("openai", "saved-model"),
                ("groq", GROQ_DEFAULT),
                ("anthropic", DEFAULT_MODEL_BY_PROVIDER["anthropic"]),
            ],
        )

    def test_the_primary_model_is_not_handed_to_another_provider(self):
        candidates = get_failover_candidates(
            "openai", "gpt-x", fallback_providers=["groq"]
        )
        self.assertEqual(candidates, [("openai", "gpt-x"), ("groq", None)])


class TestProviderDefaultsInTheResponse(unittest.IsolatedAsyncioTestCase):
    async def test_every_provider_names_its_default_model(self):
        web = MagicMock()
        web.json_response.side_effect = lambda body, status=200: body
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
                config_api,
                "request_tenant_scope",
                return_value=nullcontext(SimpleNamespace(tenant_id="default")),
            ),
            patch.object(config_api, "get_effective_config", return_value=({}, {})),
        ):
            body = await config_api.config_get_handler(MagicMock())
        self.assertEqual(
            {entry["id"]: entry["default_model"] for entry in body["providers"]},
            DEFAULT_MODEL_BY_PROVIDER,
        )


if __name__ == "__main__":
    unittest.main()
