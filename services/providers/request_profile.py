"""
Request parameters that fit the model which receives them.

Vendors differ in the name of the token limit, in whether `temperature` is
accepted, and in how reasoning is turned down. Both adapters build their payload
from the profile resolved here; a host or model without a rule keeps the plain
request.
"""

from __future__ import annotations

import copy
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any
from urllib.parse import urlparse

from .catalog import ProviderType

# The same upper bound that LLMClient applies to the caller's limit.
MAX_TOKENS_CAP = 128000
# These models count their reasoning inside the token limit.
REASONING_HEADROOM = 2048

_OPENAI_SAMPLING_PREFIXES = ("gpt-3.5", "gpt-4", "chatgpt-4o")
# Models whose guide allows `temperature` while reasoning is switched off.
_OPENAI_REASONING_OFF = re.compile(
    r"^(gpt-6-luna|gpt-6-sol|gpt-6\.1-terra|gpt-5\.4|gpt-5\.2)"
    r"(-\d{4}-\d{2}-\d{2})?$"
)
# `claude-3-5-sonnet`, `claude-sonnet-4-5`; a date suffix is not a minor version.
_CLAUDE_VERSION = re.compile(
    r"^claude-(?:(?:opus|sonnet|haiku)-)?(\d+)(?:[-.](\d{1,2})(?!\d))?"
)
_CLAUDE_4_WITH_SAMPLING = (0, 1, 5, 6)


@dataclass(frozen=True)
class RequestProfile:
    """How one request has to be written for its host and model."""

    token_field: str = "max_tokens"
    send_temperature: bool = True
    max_temperature: float | None = None
    extra: Mapping[str, Any] = field(default_factory=lambda: MappingProxyType({}))
    reserve_tokens: int = 0

    def token_limit(self, requested: int) -> int:
        if not self.reserve_tokens:
            return requested
        return min(requested + self.reserve_tokens, MAX_TOKENS_CAP)

    def temperature(self, requested: float) -> float:
        if self.max_temperature is None:
            return requested
        return min(requested, self.max_temperature)

    def extra_fields(self) -> dict[str, Any]:
        """A private copy, so a payload cannot change the rule behind it."""
        return copy.deepcopy(dict(self.extra))


_PLAIN = RequestProfile()


def _with_extra(
    extra: dict[str, Any],
    *,
    token_field: str = "max_tokens",
    reserve_tokens: int = 0,
    send_temperature: bool = True,
) -> RequestProfile:
    return RequestProfile(
        token_field=token_field,
        send_temperature=send_temperature,
        extra=MappingProxyType(extra),
        reserve_tokens=reserve_tokens,
    )


def _claude_profile(host: str, name: str) -> RequestProfile:
    match = _CLAUDE_VERSION.match(name)
    if match:
        major, minor = int(match.group(1)), int(match.group(2) or 0)
        if major == 3 or (major == 4 and minor in _CLAUDE_4_WITH_SAMPLING):
            return RequestProfile(max_temperature=1.0)
    extra = {"output_config": {"effort": "low"}} if host == "api.anthropic.com" else {}
    return _with_extra(extra, reserve_tokens=REASONING_HEADROOM, send_temperature=False)


def _openai_profile(name: str) -> RequestProfile:
    base = name.split(":")[1] if name.startswith("ft:") else name
    field_name = "max_completion_tokens"
    if base.startswith(_OPENAI_SAMPLING_PREFIXES):
        return RequestProfile(token_field=field_name)
    if _OPENAI_REASONING_OFF.match(name):
        return _with_extra({"reasoning_effort": "none"}, token_field=field_name)
    return _with_extra(
        {},
        token_field=field_name,
        reserve_tokens=REASONING_HEADROOM,
        send_temperature=False,
    )


def resolve_request_profile(
    base_url: str, model: str, api_type: ProviderType
) -> RequestProfile:
    """
    Return the request rules for a model at a base URL.

    IMPORTANT: the rules follow the exact host, not the provider name, because a
    custom or private server may run behind any provider name and must keep
    today's request. An unknown OpenAI or Claude model gets no `temperature`:
    leaving it out never fails, while sending it is rejected by current models.
    """
    host = (urlparse(str(base_url or "")).hostname or "").rstrip(".")
    # For matching only; the request keeps the name as given.
    name = str(model or "").strip().lower().removeprefix("models/")

    if api_type == ProviderType.ANTHROPIC:
        return _claude_profile(host, name) if name.startswith("claude") else _PLAIN

    if host == "api.openai.com":
        return _openai_profile(name)
    if host == "generativelanguage.googleapis.com" and name.startswith(
        ("gemini-3", "gemini-4")
    ):
        return _with_extra(
            {"reasoning_effort": "low"}, reserve_tokens=REASONING_HEADROOM
        )
    if host == "api.groq.com" and name.startswith("openai/gpt-oss-"):
        return _with_extra(
            {"reasoning_effort": "low"}, reserve_tokens=REASONING_HEADROOM
        )
    if host == "api.deepseek.com" and (
        name == "deepseek-flash" or name.startswith("deepseek-v4")
    ):
        return _with_extra({"thinking": {"type": "disabled"}})
    if host == "api.x.ai" and name == "grok-4.3":
        return _with_extra({"reasoning_effort": "none"})
    return _PLAIN
