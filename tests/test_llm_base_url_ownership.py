"""
A saved base URL and the provider's key belong together.

A base URL saved for one provider must never receive the key and the prompt of
another. Each request test therefore asserts host and key as one pair. The
transport is replaced, and the keys are dummies.
"""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from unittest.mock import patch

from services import runtime_config
from services.llm_client import LLMClient
from services.llm_model_list import fetch_remote_model_list, resolve_model_list_target

OPENAI = "https://api.openai.com/v1"
GROQ = "https://api.groq.com/openai/v1"
PRIVATE = "http://192.168.1.20:8080/v1"

KEYS = {
    "OPENCLAW_OPENAI_API_KEY": "key-of-openai",
    "OPENCLAW_GROQ_API_KEY": "key-of-groq",
    "OPENCLAW_ANTHROPIC_API_KEY": "key-of-anthropic",
}


class _ConfigCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.config_file = os.path.join(temp.name, "config.json")
        clean = {
            name: value
            for name, value in os.environ.items()
            if not name.startswith(("OPENCLAW_", "MOLTBOT_"))
            and not name.endswith("_API_KEY")
        }
        clean.update(KEYS)
        clean["OPENCLAW_STATE_DIR"] = temp.name
        for patcher in (
            patch.dict(os.environ, clean, clear=True),
            patch.object(runtime_config, "CONFIG_FILE", self.config_file),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        runtime_config.clear_runtime_overrides()
        self.addCleanup(runtime_config.clear_runtime_overrides)

    def save(self, llm=None, **blob):
        data = dict(blob)
        if llm is not None:
            # Lets a request reach the private test address.
            data["llm"] = {"allow_private_network": True, **llm}
        with open(self.config_file, "w", encoding="utf-8") as handle:
            json.dump(data, handle)

    def override(self, **values):
        ok, errors = runtime_config.set_runtime_overrides(values)
        self.assertTrue(ok, errors)

    def base_url(self, **kwargs):
        effective, sources = runtime_config.get_effective_config(**kwargs)
        return effective.get("base_url"), sources.get("base_url")

    def sent(self, **client_args):
        """Return (URL, Authorization) of the request a client would send."""
        seen = []

        def transport(**kwargs):
            seen.append((kwargs["url"], kwargs["headers"].get("Authorization")))
            return {"choices": [{"message": {"content": "OK"}}]}

        with patch(
            "services.providers.openai_compat.safe_request_json",
            side_effect=transport,
        ):
            LLMClient(max_retries=0, **client_args).complete("s", "u")
        self.assertEqual(len(seen), 1)
        return seen[0]


class TestKeyStaysWithItsHost(_ConfigCase):
    def test_another_provider_by_argument(self):
        self.save({"provider": "openai", "base_url": OPENAI, "model": "m"})
        url, auth = self.sent(provider="groq", base_url="", model="x")
        self.assertEqual(
            (url, auth), (f"{GROQ}/chat/completions", "Bearer key-of-groq")
        )

    def test_another_provider_from_the_environment(self):
        self.save({"provider": "openai", "base_url": OPENAI, "model": "m"})
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        url, auth = self.sent(model="x")
        self.assertEqual(
            (url, auth), (f"{GROQ}/chat/completions", "Bearer key-of-groq")
        )

    def test_a_private_server_saved_for_another_provider(self):
        self.save({"provider": "custom", "base_url": PRIVATE, "model": "m"})
        url, auth = self.sent(provider="openai", model="x")
        self.assertEqual(
            (url, auth), (f"{OPENAI}/chat/completions", "Bearer key-of-openai")
        )

    def test_the_provider_keeps_its_own_saved_url(self):
        self.save({"provider": "openai", "base_url": PRIVATE, "model": "m"})
        url, auth = self.sent()
        self.assertEqual(
            (url, auth), (f"{PRIVATE}/chat/completions", "Bearer key-of-openai")
        )

    def test_an_explicit_base_url_wins(self):
        self.save({"provider": "openai", "base_url": OPENAI, "model": "m"})
        url, auth = self.sent(provider="groq", base_url=PRIVATE, model="x")
        self.assertEqual(
            (url, auth), (f"{PRIVATE}/chat/completions", "Bearer key-of-groq")
        )


class TestOwnershipByLayer(_ConfigCase):
    def assertDropped(self, **kwargs):
        self.assertEqual(self.base_url(**kwargs), ("", "default"))

    def test_the_environment_sets_another_provider(self):
        self.save({"provider": "openai", "base_url": PRIVATE})
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        self.assertDropped()

    def test_a_runtime_override_sets_another_provider(self):
        self.save({"provider": "openai", "base_url": PRIVATE})
        self.override(provider="groq")
        self.assertDropped()

    def test_the_same_provider_from_a_higher_layer_keeps_it(self):
        self.save({"provider": "openai", "base_url": PRIVATE})
        os.environ["OPENCLAW_LLM_PROVIDER"] = "openai"
        self.assertEqual(self.base_url(), (PRIVATE, "persisted"))

    def test_an_alias_names_the_same_provider(self):
        self.save({"provider": "claude", "base_url": PRIVATE})
        os.environ["OPENCLAW_LLM_PROVIDER"] = "anthropic"
        self.assertEqual(self.base_url(), (PRIVATE, "persisted"))

    def test_a_layer_without_a_provider_keeps_its_value(self):
        self.save({"base_url": PRIVATE})
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        self.assertEqual(self.base_url(), (PRIVATE, "persisted"))

    def test_a_value_above_the_provider_layer_belongs(self):
        self.save({"provider": "openai"})
        os.environ["OPENCLAW_LLM_BASE_URL"] = PRIVATE
        self.assertEqual(self.base_url(), (PRIVATE, "env"))

    def test_a_value_of_the_provider_layer_belongs(self):
        self.save({"provider": "openai", "base_url": OPENAI})
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        os.environ["OPENCLAW_LLM_BASE_URL"] = PRIVATE
        self.assertEqual(self.base_url(), (PRIVATE, "env"))

    def test_an_override_value_stays_with_the_provider_of_its_layer(self):
        self.override(provider="openai", base_url=OPENAI)
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        self.assertDropped()

    def test_each_tenant_has_its_own_owner(self):
        os.environ["OPENCLAW_MULTI_TENANT_ENABLED"] = "1"
        self.save(
            tenants={
                "one": {"llm": {"provider": "openai", "base_url": PRIVATE}},
                "two": {"llm": {"provider": "groq", "base_url": PRIVATE}},
            }
        )
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        self.assertDropped(tenant_id="one")
        self.assertEqual(self.base_url(tenant_id="two"), (PRIVATE, "persisted"))


class TestProviderChangeInOneLayer(_ConfigCase):
    """An update that moves a layer to another provider leaves no URL behind."""

    def update(self, values, **kwargs):
        ok, errors = runtime_config.update_config(values, **kwargs)
        self.assertTrue(ok, errors)

    def test_saving_only_another_provider(self):
        self.save({"provider": "openai", "base_url": OPENAI, "model": "m"})
        self.update({"provider": "groq"})
        self.assertEqual(self.base_url(), ("", "default"))
        self.assertEqual(
            self.sent(model="x"),
            (f"{GROQ}/chat/completions", "Bearer key-of-groq"),
        )

    def test_overriding_only_another_provider(self):
        self.override(provider="openai", base_url=OPENAI)
        self.override(provider="groq")
        self.assertEqual(self.base_url(), ("", "default"))
        self.assertEqual(
            self.sent(model="x"),
            (f"{GROQ}/chat/completions", "Bearer key-of-groq"),
        )

    def test_naming_both_keeps_both(self):
        # The operator's opt-ins that let a private server be saved.
        os.environ["OPENCLAW_ALLOW_CUSTOM_BASE_URL"] = "1"
        os.environ["OPENCLAW_ALLOW_INSECURE_BASE_URL"] = "1"
        self.save({"provider": "openai", "base_url": OPENAI})
        self.update({"provider": "custom", "base_url": PRIVATE})
        self.assertEqual(self.base_url(), (PRIVATE, "persisted"))

    def test_the_same_provider_or_its_alias_changes_nothing(self):
        self.save({"provider": "anthropic", "base_url": PRIVATE})
        for name in ("anthropic", "claude"):
            with self.subTest(name=name):
                self.update({"provider": name})
                self.assertEqual(self.base_url(), (PRIVATE, "persisted"))

    def test_an_update_without_a_provider_changes_nothing(self):
        self.save({"provider": "openai", "base_url": PRIVATE})
        self.update({"model": "other"})
        self.assertEqual(self.base_url(), (PRIVATE, "persisted"))

    def test_an_unnamed_layer_moved_to_another_provider(self):
        self.save({"base_url": OPENAI})
        self.update({"provider": "groq"})
        self.assertEqual(self.base_url(), ("", "default"))

    def test_an_unnamed_layer_named_as_the_provider_in_use(self):
        self.save({"base_url": PRIVATE})
        self.update({"provider": "openai"})
        self.assertEqual(self.base_url(), (PRIVATE, "persisted"))

    def test_an_unnamed_layer_used_under_the_environment_provider(self):
        # The URL has served groq, so naming openai must not hand it over.
        self.save({"base_url": PRIVATE})
        os.environ["OPENCLAW_LLM_PROVIDER"] = "groq"
        self.update({"provider": "openai"})
        del os.environ["OPENCLAW_LLM_PROVIDER"]
        self.assertEqual(self.base_url(), ("", "default"))

    def test_an_unnamed_override_moved_to_another_provider(self):
        # A base URL without a provider is validated as a custom one.
        os.environ["OPENCLAW_ALLOW_CUSTOM_BASE_URL"] = "1"
        self.save({"provider": "openai"})
        self.override(base_url=OPENAI)
        self.override(provider="groq")
        self.assertEqual(self.base_url(), ("", "default"))

    def test_only_the_tenant_that_changes_loses_its_url(self):
        os.environ["OPENCLAW_MULTI_TENANT_ENABLED"] = "1"
        entry = {"provider": "openai", "base_url": PRIVATE}
        self.save(tenants={"one": {"llm": dict(entry)}, "two": {"llm": dict(entry)}})
        self.update({"provider": "groq"}, tenant_id="one")
        self.assertEqual(self.base_url(tenant_id="one"), ("", "default"))
        self.assertEqual(self.base_url(tenant_id="two"), (PRIVATE, "persisted"))


class TestModelListFollowsTheProvider(_ConfigCase):
    def target(self, override):
        self.save({"provider": "openai", "base_url": PRIVATE})
        effective, _ = runtime_config.get_effective_config()
        return resolve_model_list_target(override, effective, "default")

    def listed(self, override):
        """Return (URL, Authorization) of the model list request."""
        seen = []

        def transport(**kwargs):
            seen.append((kwargs["url"], kwargs["headers"].get("Authorization")))
            return {"data": []}

        with patch("services.safe_io.safe_request_json", side_effect=transport):
            fetch_remote_model_list(
                self.target(override),
                {},
                pack_version="0",
                allow_insecure_base_url=False,
            )
        self.assertEqual(len(seen), 1)
        return seen[0]

    def test_another_provider_gets_its_catalog_url(self):
        self.assertEqual(self.listed("groq"), (f"{GROQ}/models", "Bearer key-of-groq"))

    def test_the_configured_provider_keeps_the_saved_url(self):
        for override in ("openai", ""):
            with self.subTest(override=override):
                self.assertEqual(
                    self.listed(override),
                    (f"{PRIVATE}/models", "Bearer key-of-openai"),
                )

    def test_another_provider_without_a_catalog_url_has_none(self):
        with self.assertRaisesRegex(ValueError, "No base URL configured"):
            self.target("custom")


if __name__ == "__main__":
    unittest.main()
