"""
LLM Provider Catalog.
R16: Default base URLs and provider metadata.
R73: Provider drift governance — alias/deprecation metadata and resolution trace.
"""

import re
from dataclasses import dataclass, field
from datetime import date
from enum import Enum
from typing import Dict, List, Optional, Tuple
from urllib.parse import urlparse, urlunparse


class ProviderType(Enum):
    """Provider API type."""

    OPENAI_COMPAT = "openai_compat"
    ANTHROPIC = "anthropic"


@dataclass
class ProviderInfo:
    """Provider metadata."""

    name: str
    base_url: str
    api_type: ProviderType
    supports_vision: bool = False
    env_key_name: Optional[str] = None  # e.g., "MOLTBOT_OPENAI_API_KEY"


# Default provider catalog
PROVIDER_CATALOG: Dict[str, ProviderInfo] = {
    "openai": ProviderInfo(
        name="OpenAI",
        base_url="https://api.openai.com/v1",
        api_type=ProviderType.OPENAI_COMPAT,
        supports_vision=True,
        env_key_name="MOLTBOT_OPENAI_API_KEY",
    ),
    "anthropic": ProviderInfo(
        name="Anthropic",
        base_url="https://api.anthropic.com",
        api_type=ProviderType.ANTHROPIC,
        supports_vision=True,
        env_key_name="MOLTBOT_ANTHROPIC_API_KEY",
    ),
    "openrouter": ProviderInfo(
        name="OpenRouter",
        base_url="https://openrouter.ai/api/v1",
        api_type=ProviderType.OPENAI_COMPAT,
        supports_vision=True,
        env_key_name="MOLTBOT_OPENROUTER_API_KEY",
    ),
    "gemini": ProviderInfo(
        name="Gemini (OpenAI-compat)",
        base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        api_type=ProviderType.OPENAI_COMPAT,
        supports_vision=True,
        env_key_name="MOLTBOT_GEMINI_API_KEY",
    ),
    "groq": ProviderInfo(
        name="Groq",
        base_url="https://api.groq.com/openai/v1",
        api_type=ProviderType.OPENAI_COMPAT,
        supports_vision=False,
        env_key_name="MOLTBOT_GROQ_API_KEY",
    ),
    "deepseek": ProviderInfo(
        name="DeepSeek",
        base_url="https://api.deepseek.com/v1",
        api_type=ProviderType.OPENAI_COMPAT,
        supports_vision=False,
        env_key_name="MOLTBOT_DEEPSEEK_API_KEY",
    ),
    "xai": ProviderInfo(
        name="xAI",
        base_url="https://api.x.ai/v1",
        api_type=ProviderType.OPENAI_COMPAT,
        supports_vision=False,
        env_key_name="MOLTBOT_XAI_API_KEY",
    ),
    "ollama": ProviderInfo(
        name="Ollama (Local)",
        base_url="http://127.0.0.1:11434/v1",
        api_type=ProviderType.OPENAI_COMPAT,
        supports_vision=True,
        env_key_name=None,  # Local, no key needed
    ),
    "lmstudio": ProviderInfo(
        name="LM Studio (Local)",
        base_url="http://localhost:1234/v1",
        api_type=ProviderType.OPENAI_COMPAT,
        supports_vision=True,
        env_key_name=None,  # Local, no key needed
    ),
    "antigravity_proxy": ProviderInfo(
        name="Antigravity Claude Proxy (Local)",
        base_url="http://127.0.0.1:8080",
        api_type=ProviderType.ANTHROPIC,
        supports_vision=True,
        env_key_name=None,  # R35: Proxy runs without auth (loopback-only default)
    ),
    "custom": ProviderInfo(
        name="Custom",
        base_url="",  # User must provide
        api_type=ProviderType.OPENAI_COMPAT,
        supports_vision=False,
        env_key_name="MOLTBOT_CUSTOM_API_KEY",
    ),
}

# Default provider and model
DEFAULT_PROVIDER = "anthropic"
DEFAULT_MODEL_BY_PROVIDER = {
    "openai": "gpt-6-luna",
    "anthropic": "claude-sonnet-5-6",
    "openrouter": "anthropic/claude-sonnet-5.6",
    "gemini": "gemini-3.8-flash",
    "groq": "openai/gpt-oss-120b",
    "deepseek": "deepseek-flash",
    "xai": "grok-4.3",
    "ollama": "llama3.2",
    "lmstudio": "default",
    "antigravity_proxy": "claude-sonnet-5-5",  # A name the proxy documents
    "custom": "default",
}

# R24: Alias Tables
PROVIDER_ALIASES: Dict[str, str] = {
    "chatgpt": "openai",
    "claude": "anthropic",
    "local": "lmstudio",  # Ambiguous, but map to one
    # Common typos/variations
    "open-ai": "openai",
    "antheropic": "anthropic",
    # R35: Antigravity proxy alias
    "antigravity-proxy": "antigravity_proxy",
}

# Short names without a version, per provider. Each points to a current model.
MODEL_ALIASES: dict[str, dict[str, str]] = {
    "anthropic": {
        "opus": "claude-opus-5-6",
        "sonnet": "claude-sonnet-5-6",
        "haiku": "claude-haiku-5-5",
    },
    # Names the proxy documents.
    "antigravity_proxy": {
        "opus": "claude-opus-5-5",
        "sonnet": "claude-sonnet-5-5",
        "haiku": "claude-haiku-5-5",
    },
    "gemini": {"gemini": "gemini-3.8-flash"},
}

# Short names that stood for one version and are no longer resolved.
# IMPORTANT: this is not an alias table and must never feed a request. It only
# lets the retirement notice name a saved one; the request carries it as typed.
_REMOVED_MODEL_ALIASES: dict[str, dict[str, str]] = {
    "openai": {"gpt4": "gpt-4", "gpt35": "gpt-3.5-turbo", "gpt-3.5": "gpt-3.5-turbo"},
    "anthropic": {"claude3": "claude-3-opus-20240229"},
    "gemini": {"gemini15": "gemini-1.5-pro"},
}


# R73: Deprecated aliases — maps obsolete names to canonical names + deprecation message.
@dataclass
class DeprecationEntry:
    """Tracks a deprecated alias or model ID."""

    canonical: str
    message: str
    since_version: str = ""


DEPRECATED_PROVIDER_ALIASES: Dict[str, DeprecationEntry] = {
    "bard": DeprecationEntry(
        canonical="gemini",
        message="'bard' has been renamed to 'gemini'. Please update your config.",
        since_version="0.9.0",
    ),
}


@dataclass(frozen=True)
class ModelRetirement:
    """A model that its provider has shut down, or has announced to shut down."""

    date: str  # ISO day of the shutdown
    replacement: str


# Dates and replacements come from each provider's deprecation page; compare them
# before a release. Where a named replacement is retiring too, the provider's
# default model stands in. A model without a published date has no entry.
MODEL_RETIREMENTS: dict[str, dict[str, ModelRetirement]] = {
    "openai": {
        "gpt-4o": ModelRetirement("2027-01-14", "gpt-6-luna"),
        "gpt-4o-mini": ModelRetirement("2027-01-14", "gpt-6-luna"),
        "gpt-4.1": ModelRetirement("2027-01-14", "gpt-6-luna"),
        "gpt-4.1-mini": ModelRetirement("2027-01-14", "gpt-6-luna"),
        "gpt-4o-2024-05-13": ModelRetirement("2026-10-23", "gpt-5.6-sol"),
        "gpt-4": ModelRetirement("2026-10-23", "gpt-5.6-sol"),
        "gpt-4-turbo": ModelRetirement("2026-10-23", "gpt-5.6-sol"),
        "o1": ModelRetirement("2026-10-23", "gpt-5.6-sol"),
        "o3-mini": ModelRetirement("2026-10-23", "gpt-5.6-sol"),
        "gpt-3.5-turbo": ModelRetirement("2026-10-23", "gpt-5.6-terra"),
        "o4-mini": ModelRetirement("2026-10-23", "gpt-5.6-terra"),
        "gpt-4.1-nano": ModelRetirement("2026-10-23", "gpt-5.6-luna"),
        "gpt-3.5-turbo-1106": ModelRetirement("2026-09-28", "gpt-5.6-terra"),
        "gpt-3.5-turbo-0301": ModelRetirement("2024-09-13", "gpt-6-luna"),
        "gpt-3.5-turbo-0613": ModelRetirement("2024-09-13", "gpt-6-luna"),
        "gpt-3.5-turbo-16k-0613": ModelRetirement("2024-09-13", "gpt-6-luna"),
        "gpt-4-0314": ModelRetirement("2026-03-26", "gpt-6-luna"),
        "gpt-4-32k": ModelRetirement("2025-06-06", "gpt-6-luna"),
        "o1-mini": ModelRetirement("2025-10-27", "gpt-6-luna"),
        "chatgpt-4o-latest": ModelRetirement("2026-02-17", "gpt-6-luna"),
        "gpt-5-chat-latest": ModelRetirement("2026-07-23", "gpt-5.6-sol"),
        "gpt-5.1-chat-latest": ModelRetirement("2026-07-23", "gpt-5.6-sol"),
        "gpt-5.2-chat-latest": ModelRetirement("2026-08-10", "gpt-5.6-sol"),
        "gpt-5.3-chat-latest": ModelRetirement("2026-08-10", "gpt-5.6-sol"),
        "gpt-5": ModelRetirement("2026-12-11", "gpt-6.2-sol"),
        "o3": ModelRetirement("2026-12-11", "gpt-6.2-sol"),
        "gpt-5-mini": ModelRetirement("2026-12-11", "gpt-6.1-terra"),
        "gpt-5-nano": ModelRetirement("2026-12-11", "gpt-6-luna"),
        "gpt-5.1": ModelRetirement("2027-04-01", "gpt-6.2-sol"),
        "gpt-5.4-nano": ModelRetirement("2027-04-01", "gpt-6-luna"),
    },
    "anthropic": {
        "claude-opus-4-5-20251101": ModelRetirement("2027-01-22", "claude-opus-5-6"),
        "claude-sonnet-4-5-20250929": ModelRetirement(
            "2026-11-30", "claude-sonnet-5-6"
        ),
        "claude-opus-4-1-20250805": ModelRetirement("2026-08-05", "claude-opus-4-8"),
        "claude-sonnet-4-20250514": ModelRetirement("2026-06-15", "claude-sonnet-5-5"),
        "claude-opus-4-20250514": ModelRetirement("2026-06-15", "claude-opus-4-8"),
        "claude-3-haiku-20240307": ModelRetirement(
            "2026-04-20", "claude-haiku-4-5-20251001"
        ),
        "claude-3-5-haiku-20241022": ModelRetirement(
            "2026-02-19", "claude-haiku-4-5-20251001"
        ),
        # The `-latest` name Anthropic documents for that snapshot.
        "claude-3-5-haiku-latest": ModelRetirement(
            "2026-02-19", "claude-haiku-4-5-20251001"
        ),
        "claude-3-7-sonnet-20250219": ModelRetirement(
            "2026-02-19", "claude-sonnet-5-5"
        ),
        "claude-3-opus-20240229": ModelRetirement("2026-01-05", "claude-opus-4-8"),
        "claude-3-5-sonnet-20240620": ModelRetirement(
            "2025-10-28", "claude-sonnet-5-5"
        ),
        "claude-3-5-sonnet-20241022": ModelRetirement(
            "2025-10-28", "claude-sonnet-5-5"
        ),
        "claude-2.0": ModelRetirement("2025-07-21", "claude-opus-4-8"),
        "claude-2.1": ModelRetirement("2025-07-21", "claude-opus-4-8"),
        "claude-3-sonnet-20240229": ModelRetirement("2025-07-21", "claude-sonnet-5-5"),
        "claude-1.0": ModelRetirement("2024-11-06", "claude-haiku-4-5-20251001"),
        "claude-1.1": ModelRetirement("2024-11-06", "claude-haiku-4-5-20251001"),
        "claude-1.2": ModelRetirement("2024-11-06", "claude-haiku-4-5-20251001"),
        "claude-1.3": ModelRetirement("2024-11-06", "claude-haiku-4-5-20251001"),
        "claude-instant-1.0": ModelRetirement(
            "2024-11-06", "claude-haiku-4-5-20251001"
        ),
        "claude-instant-1.1": ModelRetirement(
            "2024-11-06", "claude-haiku-4-5-20251001"
        ),
        "claude-instant-1.2": ModelRetirement(
            "2024-11-06", "claude-haiku-4-5-20251001"
        ),
    },
    "gemini": {
        "gemini-pro": ModelRetirement("2025-02-18", "gemini-3.8-flash"),
        "gemini-1.5-pro": ModelRetirement("2025-09-29", "gemini-3.8-flash"),
        "gemini-2.0-flash": ModelRetirement("2026-06-01", "gemini-3.6-flash"),
    },
    "groq": {
        "llama-3.3-70b-versatile": ModelRetirement("2026-08-16", "openai/gpt-oss-120b"),
    },
    "deepseek": {
        "deepseek-chat": ModelRetirement("2026-07-24", "deepseek-flash"),
        "deepseek-reasoner": ModelRetirement("2026-07-24", "deepseek-flash"),
    },
    "xai": {
        "grok-3": ModelRetirement("2026-05-15", "grok-4.3"),
    },
}

_SNAPSHOT_SUFFIX = re.compile(r"-(?:\d{4}-\d{2}-\d{2}|\d{4})$")
_CLAUDE_DATE = re.compile(r"-\d{8}$")


def _host(url: str) -> str:
    return (urlparse(str(url or "")).hostname or "").rstrip(".")


def _match_retirement(provider: str, name: str) -> ModelRetirement | None:
    """
    Look a lower-case model name up in one provider's table.

    IMPORTANT: never match by prefix. `gpt-5` must not catch `gpt-5.4`, nor
    `gpt-4o` catch `gpt-4o-mini`: a current model would be reported as retired.
    """
    table = MODEL_RETIREMENTS.get(provider, {})
    if name in table:
        return table[name]
    if provider == "openai":
        return table.get(_SNAPSHOT_SUFFIX.sub("", name))
    if provider == "anthropic":
        # A name without its date stands for the latest listed snapshot.
        dated = [key for key in table if _CLAUDE_DATE.sub("", key) == name]
        return table[max(dated)] if dated else None
    return None


def find_model_retirement(
    provider: str, model: str, base_url: str = ""
) -> ModelRetirement | None:
    """
    Return the retirement of a model, when requests go to the provider itself.

    Another server may serve a model under the same name, so a base URL on
    another host has no retirement.
    """
    info = PROVIDER_CATALOG.get(provider)
    if info is None or (base_url and _host(base_url) != _host(info.base_url)):
        return None
    name = str(model or "").strip().lower().removeprefix("models/")
    name = MODEL_ALIASES.get(provider, {}).get(name, name)
    name = _REMOVED_MODEL_ALIASES.get(provider, {}).get(name, name)
    return _match_retirement(provider, name)


def build_model_notice(
    provider: str, model: str, base_url: str, today: date
) -> dict[str, str] | None:
    """Return the notice for a retiring or retired model, as of `today`."""
    entry = find_model_retirement(provider, model, base_url)
    if entry is None:
        return None
    retired = today >= date.fromisoformat(entry.date)
    return {
        "code": "llm_model_retired" if retired else "llm_model_retiring",
        "date": entry.date,
        "replacement": entry.replacement,
    }


def resolve_provider_with_trace(provider: str) -> Tuple[str, List[str]]:
    """
    R73: Resolve provider ID through alias + deprecation chain.

    Returns:
        (final_provider_id, list_of_diagnostic_messages)
    """
    trace: List[str] = []
    original = provider
    p = provider.lower().strip()

    # Step 1: Check deprecated aliases (logs warning)
    dep = DEPRECATED_PROVIDER_ALIASES.get(p)
    if dep:
        trace.append(f"DEPRECATED: '{p}' -> '{dep.canonical}' ({dep.message})")
        p = dep.canonical

    # Step 2: Check regular aliases
    if p in PROVIDER_ALIASES:
        canonical = PROVIDER_ALIASES[p]
        trace.append(f"ALIAS: '{p}' -> '{canonical}'")
        p = canonical

    if p != original.lower().strip():
        trace.insert(0, f"INPUT: '{original}'")
        trace.append(f"FINAL: '{p}'")
    else:
        trace.append(f"RESOLVED: '{p}' (no transformation)")

    return p, trace


def resolve_model_with_trace(model: str, provider: str = "") -> Tuple[str, List[str]]:
    """
    R73: Resolve model ID through alias + deprecation chain.

    Returns:
        (final_model_id, list_of_diagnostic_messages)
    """
    trace: List[str] = []
    original = model
    m = model.strip()
    m_lower = m.lower()

    # Step 1: Check retired models, of any provider: this trace has none.
    # A retired model is reported and never replaced.
    for owner in MODEL_RETIREMENTS:
        entry = _match_retirement(owner, m_lower)
        if entry:
            trace.append(
                f"DEPRECATED: '{m}' -> '{entry.replacement}' "
                f"({owner} shutdown date {entry.date})"
            )

    # Step 2: Check regular aliases
    resolved = normalize_model_id(m, provider)
    if resolved != m:
        trace.append(f"ALIAS: '{m_lower}' -> '{resolved}'")
        m = resolved

    if m != original:
        trace.insert(0, f"INPUT: '{original}'")
        trace.append(f"FINAL: '{m}'")
    else:
        trace.append(f"RESOLVED: '{m}' (no transformation)")

    return m, trace


def get_provider_governance_info() -> Dict[str, dict]:
    """
    R73: Return governance metadata for all providers.
    Used for diagnostics and frontend display.
    """
    info = {}
    for pid, pinfo in PROVIDER_CATALOG.items():
        entry: dict = {
            "name": pinfo.name,
            "default_model": DEFAULT_MODEL_BY_PROVIDER.get(pid),
            "api_type": pinfo.api_type.value,
            "requires_key": pinfo.env_key_name is not None,
        }
        # Check if any deprecated alias points here
        dep_aliases = [
            k for k, v in DEPRECATED_PROVIDER_ALIASES.items() if v.canonical == pid
        ]
        if dep_aliases:
            entry["deprecated_aliases"] = dep_aliases

        # Check regular aliases
        aliases = [k for k, v in PROVIDER_ALIASES.items() if v == pid]
        if aliases:
            entry["aliases"] = aliases

        info[pid] = entry
    return info


def normalize_provider_id(provider: str) -> str:
    """Normalize provider ID (resolve deprecated + regular aliases)."""
    p = provider.lower().strip()
    # R73: Check deprecated aliases first
    dep = DEPRECATED_PROVIDER_ALIASES.get(p)
    if dep:
        p = dep.canonical
    return PROVIDER_ALIASES.get(p, p)


def normalize_provider_base_url(provider: str, base_url: str) -> str:
    """
    Normalize provider-specific base URL compatibility seams.

    Currently used to keep Ollama's OpenAI-compatible endpoint path aligned to
    `/v1` even when older persisted configs still store the historical root URL.
    """
    value = str(base_url or "").strip()
    if not value:
        return ""

    if normalize_provider_id(str(provider or "")) != "ollama":
        return value

    try:
        parsed = urlparse(value)
    except Exception:
        return value

    # IMPORTANT: old Ollama configs may still store the root OpenAI-compat host.
    # Normalize only the empty-path form to `/v1`; do not rewrite custom subpaths.
    if parsed.path not in ("", "/"):
        return value

    return urlunparse(parsed._replace(path="/v1"))


def normalize_model_id(model: str, provider: str = "") -> str:
    """Resolve a short name of this provider; every other name stays as typed."""
    name = str(model).strip()
    if not provider:
        return name
    aliases = MODEL_ALIASES.get(normalize_provider_id(provider), {})
    return aliases.get(name.lower(), name)


def get_provider_info(provider: str) -> Optional[ProviderInfo]:
    """Get provider info by name."""
    return PROVIDER_CATALOG.get(provider.lower())


def list_providers() -> list:
    """List all available provider names."""
    return list(PROVIDER_CATALOG.keys())


def _normalize_host(host: str) -> str:
    return host.lower().strip().rstrip(".")


def is_loopback_host(host: str) -> bool:
    """Return True if host is one of the canonical loopback names."""
    return _normalize_host(host) in {"localhost", "127.0.0.1", "::1"}


def get_loopback_host_aliases(host: str) -> set[str]:
    """
    Return canonical loopback aliases when host is loopback.

    This intentionally returns all canonical aliases so validation remains stable
    regardless of whether callers use localhost, IPv4 loopback, or IPv6 loopback.
    """
    if not is_loopback_host(host):
        return set()
    return {"localhost", "127.0.0.1", "::1"}


def is_local_provider(provider: str) -> bool:
    """
    Return True for catalog providers intended for local-loopback use.

    Local providers are identified by:
    - no API key requirement, and
    - loopback default endpoint or explicit "(Local)" naming.
    """
    info = get_provider_info(provider)
    if not info:
        return False
    if info.env_key_name is not None:
        return False

    try:
        parsed = urlparse(info.base_url or "")
        host = parsed.hostname or ""
    except Exception:
        host = ""

    return is_loopback_host(host) or info.name.lower().endswith("(local)")


def get_default_public_llm_hosts() -> set[str]:
    """
    Return the default *public* LLM hosts that are safe to allow by default.

    Rationale:
    - We want built-in providers to work out-of-the-box without requiring users to
      configure an SSRF allowlist.
    - Custom Base URLs must still pass SSRF validation (host allowlist + public IP).
    - Local providers are intentionally excluded from this *public* allowlist.
      Their loopback behavior is handled by explicit provider-aware controls.
    """
    hosts: set[str] = set()

    for info in PROVIDER_CATALOG.values():
        if not info.base_url:
            continue
        try:
            parsed = urlparse(info.base_url)
        except Exception:
            continue

        if parsed.scheme != "https":
            continue

        host = parsed.hostname
        if not host:
            continue

        host = host.lower().rstrip(".")
        if host in ("localhost", "127.0.0.1", "::1"):
            continue

        hosts.add(host)

    return hosts
