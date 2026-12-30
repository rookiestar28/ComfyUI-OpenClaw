"""
Request parameters must fit the model that receives them.

Every payload is read at the adapter boundary (the JSON body handed to safe_io),
so the tests hold no matter how the adapters build it.
"""

from __future__ import annotations

import json
import unittest
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from api import config as config_api
from services.providers import anthropic, openai_compat

MESSAGES = [{"role": "user", "content": "hi"}]

OPENAI = "https://api.openai.com/v1"
ANTHROPIC = "https://api.anthropic.com"
GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai"
GROQ = "https://api.groq.com/openai/v1"
DEEPSEEK = "https://api.deepseek.com/v1"
XAI = "https://api.x.ai/v1"


def _openai_payload(base_url, model, *, temperature=0.7, max_tokens=512, **kwargs):
    with patch("services.providers.openai_compat.safe_request_json") as mock_safe:
        mock_safe.return_value = {"choices": [{"message": {"content": "ok"}}]}
        openai_compat.make_request(
            base_url,
            "test-key",
            MESSAGES,
            model,
            temperature=temperature,
            max_tokens=max_tokens,
            **kwargs,
        )
    return mock_safe.call_args.kwargs["json_body"]


def _openai_stream_payload(base_url, model):
    with patch("services.providers.openai_compat.safe_request_text_stream") as mock:
        mock.return_value = iter(["data: [DONE]"])
        openai_compat.make_request_stream(
            base_url, "test-key", MESSAGES, model, temperature=0.7, max_tokens=512
        )
    return mock.call_args.kwargs["json_body"]


def _anthropic_payload(base_url, model, *, temperature=0.7, max_tokens=512):
    with patch("services.providers.anthropic.safe_request_json") as mock_safe:
        mock_safe.return_value = {"content": [{"type": "text", "text": "ok"}]}
        anthropic.make_request(
            base_url,
            "test-key",
            MESSAGES,
            model,
            system="sys",
            temperature=temperature,
            max_tokens=max_tokens,
        )
    return mock_safe.call_args.kwargs["json_body"]


class TestOpenAIHostRequests(unittest.TestCase):
    def test_sampling_models_use_the_completion_token_field(self):
        for model in (
            "gpt-3.5-turbo",
            "gpt-4",
            "gpt-4o",
            "gpt-4o-mini",
            "gpt-4.1",
            "chatgpt-4o-latest",
            "ft:gpt-4o-mini:org::abc123",
        ):
            with self.subTest(model=model):
                self.assertEqual(
                    _openai_payload(OPENAI, model),
                    {
                        "model": model,
                        "messages": MESSAGES,
                        "temperature": 0.7,
                        "max_completion_tokens": 512,
                    },
                )

    def test_reasoning_can_be_switched_off_for_the_named_models(self):
        for model in (
            "gpt-6-luna",
            "gpt-6-sol",
            "gpt-6.1-terra",
            "gpt-5.4",
            "gpt-5.2",
            "gpt-5.4-2026-03-05",
        ):
            with self.subTest(model=model):
                self.assertEqual(
                    _openai_payload(OPENAI, model),
                    {
                        "model": model,
                        "messages": MESSAGES,
                        "temperature": 0.7,
                        "max_completion_tokens": 512,
                        "reasoning_effort": "none",
                    },
                )

    def test_every_other_model_omits_temperature_and_adds_headroom(self):
        for model in ("gpt-5", "gpt-5.4-mini", "gpt-5.5", "o3", "o4-mini", "gpt-9"):
            with self.subTest(model=model):
                self.assertEqual(
                    _openai_payload(OPENAI, model),
                    {
                        "model": model,
                        "messages": MESSAGES,
                        "max_completion_tokens": 2560,
                    },
                )

    def test_headroom_stays_within_the_token_cap(self):
        payload = _openai_payload(OPENAI, "o3", max_tokens=127000)
        self.assertEqual(payload["max_completion_tokens"], 128000)


class TestClaudeRequests(unittest.TestCase):
    def test_earlier_models_keep_temperature_and_token_limit(self):
        for model in (
            "claude-3-haiku-20240307",
            "claude-3-5-sonnet-20241022",
            "claude-3-7-sonnet-latest",
            "claude-sonnet-4-0",
            "claude-sonnet-4-20250514",
            "claude-opus-4-1-20250805",
            "claude-haiku-4-5-20251001",
            "claude-sonnet-4-6",
        ):
            with self.subTest(model=model):
                self.assertEqual(
                    _anthropic_payload(ANTHROPIC, model),
                    {
                        "model": model,
                        "messages": MESSAGES,
                        "max_tokens": 512,
                        "temperature": 0.7,
                        "system": "sys",
                    },
                )

    def test_earlier_models_cap_temperature_at_one(self):
        payload = _anthropic_payload(ANTHROPIC, "claude-sonnet-4-6", temperature=1.5)
        self.assertEqual(payload["temperature"], 1.0)

    def test_later_models_on_the_vendor_host(self):
        for model in (
            "claude-opus-4-7",
            "claude-sonnet-5-6",
            "claude-opus-5-5",
            "claude-haiku-5-5",
        ):
            with self.subTest(model=model):
                self.assertEqual(
                    _anthropic_payload(ANTHROPIC, model),
                    {
                        "model": model,
                        "messages": MESSAGES,
                        "max_tokens": 2560,
                        "system": "sys",
                        "output_config": {"effort": "low"},
                    },
                )

    def test_later_models_behind_another_host_get_no_effort_field(self):
        self.assertEqual(
            _anthropic_payload("http://127.0.0.1:8080", "claude-sonnet-5-5"),
            {
                "model": "claude-sonnet-5-5",
                "messages": MESSAGES,
                "max_tokens": 2560,
                "system": "sys",
            },
        )


class TestOtherVendorRequests(unittest.TestCase):
    def test_vendor_rows(self):
        rows = (
            (GEMINI, "gemini-3.8-flash", {"reasoning_effort": "low"}, 2560),
            (GEMINI, "gemini-4-pro", {"reasoning_effort": "low"}, 2560),
            (GROQ, "openai/gpt-oss-120b", {"reasoning_effort": "low"}, 2560),
            (DEEPSEEK, "deepseek-flash", {"thinking": {"type": "disabled"}}, 512),
            (DEEPSEEK, "deepseek-v4-pro", {"thinking": {"type": "disabled"}}, 512),
            (XAI, "grok-4.3", {"reasoning_effort": "none"}, 512),
        )
        for base_url, model, extra, tokens in rows:
            with self.subTest(model=model):
                expected = {
                    "model": model,
                    "messages": MESSAGES,
                    "temperature": 0.7,
                    "max_tokens": tokens,
                    **extra,
                }
                self.assertEqual(_openai_payload(base_url, model), expected)


class TestUnchangedRequests(unittest.TestCase):
    """Hosts and models without a rule keep the exact request bytes."""

    def test_openai_compatible_bytes(self):
        rows = (
            ("https://openrouter.ai/api/v1", "anthropic/claude-sonnet-5.6"),
            ("http://127.0.0.1:11434/v1", "llama3.2"),
            ("http://localhost:1234/v1", "default"),
            ("https://llm.example.com/v1", "gpt-6-luna"),
            # A private server behind provider=openai follows the host.
            ("http://192.168.1.10:8000/v1", "o3"),
            ("https://api.openai.com.example.com/v1", "gpt-9"),
            (GEMINI, "gemini-2.5-flash"),
            (GROQ, "llama-3.3-70b-versatile"),
            (DEEPSEEK, "deepseek-chat"),
            (XAI, "grok-3"),
        )
        for base_url, model in rows:
            with self.subTest(base_url=base_url, model=model):
                self.assertEqual(
                    json.dumps(_openai_payload(base_url, model)),
                    '{"model": "%s", "messages": [{"role": "user", "content": "hi"}], '
                    '"temperature": 0.7, "max_tokens": 512}' % model,
                )

    def test_non_claude_name_in_the_anthropic_adapter(self):
        self.assertEqual(
            json.dumps(_anthropic_payload("http://127.0.0.1:8080", "gemini-3-flash")),
            '{"model": "gemini-3-flash", "messages": [{"role": "user", '
            '"content": "hi"}], "max_tokens": 512, "temperature": 0.7, '
            '"system": "sys"}',
        )


class TestStreamingAndTools(unittest.TestCase):
    def test_streaming_differs_only_by_the_stream_flag(self):
        for base_url, model in ((OPENAI, "gpt-6-luna"), (OPENAI, "o3")):
            with self.subTest(model=model):
                streamed = _openai_stream_payload(base_url, model)
                self.assertTrue(streamed.pop("stream"))
                plain = _openai_payload(base_url, model)
                self.assertEqual(streamed, plain)
                self.assertIn("max_completion_tokens", plain)

    def test_tools_are_kept(self):
        tool = {
            "type": "function",
            "function": {
                "name": "lookup",
                "description": "d",
                "parameters": {"type": "object", "properties": {}},
            },
        }
        payload = _openai_payload(
            OPENAI, "gpt-6-luna", tools=[tool], tool_choice="auto"
        )
        self.assertEqual(payload["tools"][0]["function"]["name"], "lookup")
        self.assertEqual(payload["tool_choice"], "auto")
        self.assertEqual(payload["reasoning_effort"], "none")


class TestEmptyAnswers(unittest.TestCase):
    def test_openai_compatible_text_is_always_a_string(self):
        for message in ({"content": None}, {}, {"content": ""}):
            with self.subTest(message=message):
                with patch(
                    "services.providers.openai_compat.safe_request_json"
                ) as mock_safe:
                    mock_safe.return_value = {"choices": [{"message": message}]}
                    result = openai_compat.make_request(
                        OPENAI, "test-key", MESSAGES, "gpt-6-luna"
                    )
                self.assertEqual(result["text"], "")

    def test_anthropic_text_is_always_a_string(self):
        answers = (
            {"content": [{"type": "thinking", "thinking": "..."}]},
            {"content": [{"type": "text", "text": None}]},
            {"content": None},
            {},
        )
        for raw in answers:
            with self.subTest(raw=raw):
                with patch("services.providers.anthropic.safe_request_json") as mock:
                    mock.return_value = raw
                    result = anthropic.make_request(
                        ANTHROPIC, "test-key", MESSAGES, "claude-sonnet-5-6"
                    )
                self.assertEqual(result["text"], "")


class TestConnectionTestRoute(unittest.IsolatedAsyncioTestCase):
    async def _run(self, text):
        request = MagicMock()
        request.json = AsyncMock(return_value={})
        web = MagicMock()
        web.json_response.side_effect = lambda body, status=200: (body, status)
        client = MagicMock(provider="openai", model="gpt-6-luna")
        client.complete.return_value = {"text": text}
        audit = MagicMock()
        tenant = SimpleNamespace(tenant_id="default")
        with (
            patch.object(config_api, "web", web),
            patch.object(config_api, "get_admin_token", return_value="configured"),
            patch.object(
                config_api, "require_same_origin_if_no_token", return_value=None
            ),
            patch.object(config_api, "check_rate_limit", return_value=True),
            patch.object(
                config_api, "resolve_token_info", return_value=SimpleNamespace()
            ),
            patch.object(config_api, "require_admin_token", return_value=(True, None)),
            patch.object(
                config_api, "request_tenant_scope", return_value=nullcontext(tenant)
            ),
            patch.object(config_api, "LLMClient", return_value=client),
            patch.object(config_api, "emit_audit_event", audit),
        ):
            body, status = await config_api.llm_test_handler(request)
        return body, status, client, audit

    async def test_an_answer_is_a_success(self):
        body, status, client, _audit = await self._run(" OK ")
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        self.assertEqual(body["response"], "OK")
        self.assertEqual(client.complete.call_args.kwargs["max_tokens"], 64)

    async def test_an_empty_answer_has_its_own_code(self):
        for text in ("", "   ", None):
            with self.subTest(text=text):
                body, status, _client, audit = await self._run(text)
                self.assertNotEqual(status, 500)
                self.assertFalse(body["ok"])
                self.assertEqual(body["error"], "llm_test_empty_response")
                self.assertEqual(audit.call_args.kwargs["outcome"], "error")


if __name__ == "__main__":
    unittest.main()
