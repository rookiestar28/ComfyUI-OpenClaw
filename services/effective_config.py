"""
R148 effective-config facade.

Provides one supported read surface for high-frequency LLM config consumers so
provider/model/base_url/api-key resolution does not drift across modules.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from .providers.catalog import (
    DEFAULT_MODEL_BY_PROVIDER,
    DEFAULT_PROVIDER,
    get_provider_info,
    normalize_provider_base_url,
    normalize_provider_id,
)
from .providers.keys import get_api_key_for_provider
from .runtime_config import get_effective_config


def get_effective_llm_config() -> tuple[dict[str, Any], dict[str, Any]]:
    return get_effective_config()


def get_effective_llm_provider() -> str:
    effective, _sources = get_effective_llm_config()
    return str(effective.get("provider") or DEFAULT_PROVIDER).lower()


def get_effective_llm_model(provider: str) -> str:
    effective, _sources = get_effective_llm_config()
    configured_model = effective.get("model")
    if configured_model and is_configured_provider(provider, effective):
        return str(configured_model)
    return DEFAULT_MODEL_BY_PROVIDER.get(provider, "default")


def is_configured_provider(provider: str, effective: Mapping[str, Any]) -> bool:
    """Whether `provider` names the configured provider, by ID or alias."""
    current = str(effective.get("provider") or "")
    return normalize_provider_id(str(provider)) == normalize_provider_id(current)


def configured_base_url_for(provider: str, effective: Mapping[str, Any]) -> str:
    """Return the configured base URL if `provider` is the configured one, else ""."""
    # IMPORTANT: a base URL without its provider sends a key to a foreign host.
    # Every caller that names a provider reads the URL through this comparison.
    if not is_configured_provider(provider, effective):
        return ""
    return str(effective.get("base_url") or "").strip()


def get_effective_llm_base_url(provider: str) -> str:
    effective, _sources = get_effective_llm_config()
    configured_base_url = configured_base_url_for(provider, effective)
    if configured_base_url:
        # IMPORTANT: persisted Ollama configs may still store the historical root URL
        # without `/v1`; normalize at the shared facade so all consumers stay aligned.
        return normalize_provider_base_url(provider, configured_base_url)

    info = get_provider_info(provider)
    if info:
        return normalize_provider_base_url(provider, info.base_url)

    raise ValueError(f"Unknown provider: {provider}")


def get_effective_llm_api_key(
    provider: str | None = None, tenant_id: str | None = None
) -> str | None:
    resolved_provider = str(provider or get_effective_llm_provider()).lower()
    return get_api_key_for_provider(resolved_provider, tenant_id=tenant_id)
