"""
Runtime Config Service (R21/S13/R70).
Compatibility facade for non-secret LLM configuration precedence, validation,
and persistence.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional, Tuple

from .providers.catalog import DEFAULT_MODEL_BY_PROVIDER, normalize_provider_id

logger = logging.getLogger("ComfyUI-OpenClaw.services.runtime_config")

try:
    from .config_layers import clear_runtime_overrides as _clear_runtime_overrides
    from .config_layers import get_runtime_overrides as _get_runtime_overrides
    from .config_layers import resolve_layered_config
    from .config_layers import set_runtime_overrides as _set_runtime_overrides
except ImportError:
    try:
        from services.config_layers import (
            clear_runtime_overrides as _clear_runtime_overrides,  # type: ignore
        )
        from services.config_layers import (
            get_runtime_overrides as _get_runtime_overrides,  # type: ignore
        )
        from services.config_layers import resolve_layered_config  # type: ignore
        from services.config_layers import (
            set_runtime_overrides as _set_runtime_overrides,  # type: ignore
        )
    except ImportError:
        _RUNTIME_OVERRIDES: Dict[str, Dict[str, Any]] = {}

        def _get_runtime_overrides(section):  # type: ignore
            return dict(_RUNTIME_OVERRIDES.get(section, {}))

        def _set_runtime_overrides(section, updates):  # type: ignore
            current = dict(_RUNTIME_OVERRIDES.get(section, {}))
            for key, value in updates.items():
                if value is None:
                    current.pop(key, None)
                else:
                    current[key] = value
            if current:
                _RUNTIME_OVERRIDES[section] = current
            else:
                _RUNTIME_OVERRIDES.pop(section, None)
            return dict(current)

        def _clear_runtime_overrides(section, keys=None):  # type: ignore
            if keys is None:
                _RUNTIME_OVERRIDES.pop(section, None)
                return
            current = _RUNTIME_OVERRIDES.get(section)
            if not current:
                return
            for key in keys:
                current.pop(key, None)
            if not current:
                _RUNTIME_OVERRIDES.pop(section, None)

        def resolve_layered_config(  # type: ignore
            *,
            ordered_keys,
            defaults,
            persisted=None,
            runtime_overrides=None,
            env_getter=None,
            normalize_value=None,
        ):
            persisted = dict(persisted or {})
            runtime_overrides = dict(runtime_overrides or {})
            effective = {}
            sources = {}
            for key in ordered_keys:
                value = defaults.get(key)
                source = "default"
                if key in persisted:
                    value = persisted.get(key)
                    source = SOURCE_PERSISTED
                if key in runtime_overrides:
                    value = runtime_overrides.get(key)
                    source = SOURCE_RUNTIME_OVERRIDE
                if env_getter is not None:
                    env_value = env_getter(key)
                    if env_value is not None:
                        value = env_value
                        source = SOURCE_ENV
                if normalize_value is not None:
                    value = normalize_value(key, value, source)
                effective[key] = value
                sources[key] = source
            return effective, sources


try:
    from .runtime_config_policy import (
        ALLOWED_LLM_KEYS,
        DEFAULTS,
        ENV_MAPPINGS,
        LLM_KEY_ORDER,
        SOURCE_ENV,
        SOURCE_PERSISTED,
        SOURCE_RUNTIME_OVERRIDE,
        SSRFError,
    )
    from .runtime_config_policy import env_flag as _env_flag_impl
    from .runtime_config_policy import get_admin_token, get_apply_semantics
    from .runtime_config_policy import get_env_value as _get_env_value_impl
    from .runtime_config_policy import (
        get_llm_egress_controls,
        get_scheduler_config,
        get_settings_schema_map,
        is_config_write_enabled,
        is_loopback_client,
    )
    from .runtime_config_policy import merge_config_value as _merge_config_value_impl
    from .runtime_config_policy import normalize_llm_layer_value, validate_admin_token
    from .runtime_config_policy import (
        validate_config_update as _validate_config_update_impl,
    )
    from .runtime_config_policy import validate_outbound_url
except ImportError:
    from services.runtime_config_policy import (
        ALLOWED_LLM_KEYS,
        DEFAULTS,
        ENV_MAPPINGS,
        LLM_KEY_ORDER,
        SOURCE_ENV,
        SOURCE_PERSISTED,
        SOURCE_RUNTIME_OVERRIDE,
        SSRFError,
    )
    from services.runtime_config_policy import (
        env_flag as _env_flag_impl,  # type: ignore
    )
    from services.runtime_config_policy import get_admin_token, get_apply_semantics
    from services.runtime_config_policy import get_env_value as _get_env_value_impl
    from services.runtime_config_policy import (
        get_llm_egress_controls,
        get_scheduler_config,
        get_settings_schema_map,
        is_config_write_enabled,
        is_loopback_client,
    )
    from services.runtime_config_policy import (
        merge_config_value as _merge_config_value_impl,
    )
    from services.runtime_config_policy import (
        normalize_llm_layer_value,
        validate_admin_token,
    )
    from services.runtime_config_policy import (
        validate_config_update as _validate_config_update_impl,
    )
    from services.runtime_config_policy import validate_outbound_url

try:
    from .runtime_config_projection import RuntimeConfig, build_runtime_config_snapshot
except ImportError:
    from services.runtime_config_projection import (  # type: ignore
        RuntimeConfig,
        build_runtime_config_snapshot,
    )

try:
    from .runtime_config_store import (
        DEFAULT_TENANT_ID,
        get_default_config_file,
        get_runtime_override_section,
        load_file_config,
        resolve_active_tenant_id,
        save_file_config,
        tenant_llm_config_view,
    )
except ImportError:
    from services.runtime_config_store import (  # type: ignore
        DEFAULT_TENANT_ID,
        get_default_config_file,
        get_runtime_override_section,
        load_file_config,
        resolve_active_tenant_id,
        save_file_config,
        tenant_llm_config_view,
    )

try:
    from .runtime_guardrails import get_runtime_guardrails_snapshot
except ImportError:
    from services.runtime_guardrails import (
        get_runtime_guardrails_snapshot,  # type: ignore
    )


# CRITICAL: keep CONFIG_FILE as a facade-owned compatibility seam because tests
# and callers patch `services.runtime_config.CONFIG_FILE` directly.
CONFIG_FILE = get_default_config_file()


def _get_env_value(key: str) -> Optional[str]:
    return _get_env_value_impl(key, logger=logger)


def _env_flag(primary: str, legacy: str, default: bool = False) -> bool:
    return _env_flag_impl(primary, legacy, default)


def _runtime_override_section(tenant_id: Optional[str] = None) -> str:
    return get_runtime_override_section(tenant_id)


def _load_file_config() -> Dict[str, Any]:
    return load_file_config(CONFIG_FILE, logger=logger)


def _save_file_config(config: Dict[str, Any]) -> bool:
    return save_file_config(CONFIG_FILE, config, logger=logger)


def _merge_config_value(base: Any, patch: Any, key: str = "") -> Any:
    return _merge_config_value_impl(base, patch, key=key)


def get_runtime_overrides(tenant_id: Optional[str] = None) -> Dict[str, Any]:
    return _get_runtime_overrides(_runtime_override_section(tenant_id))


def set_runtime_overrides(
    updates: Dict[str, Any], tenant_id: Optional[str] = None
) -> Tuple[bool, list]:
    sanitized, errors = validate_config_update(updates)
    if errors:
        return False, errors
    section = _runtime_override_section(tenant_id)
    in_effect = get_effective_config(tenant_id)[0].get("provider")
    left = _left_by_provider_change(
        _get_runtime_overrides(section), sanitized, in_effect
    )
    # A `None` value removes the key from the layer.
    _set_runtime_overrides(section, {**sanitized, **dict.fromkeys(left)})
    return True, []


def clear_runtime_overrides(
    keys: Optional[List[str]] = None, tenant_id: Optional[str] = None
) -> None:
    _clear_runtime_overrides(_runtime_override_section(tenant_id), keys=keys)


# A higher number is a higher layer.
_LAYER_RANK = {
    "default": 0,
    SOURCE_PERSISTED: 1,
    SOURCE_RUNTIME_OVERRIDE: 2,
    SOURCE_ENV: 3,
}


# Saved values that mean something only together with their provider.
_PROVIDER_BOUND_KEYS = ("base_url", "model", "fallback_models")


def _left_by_provider_change(
    layer: dict[str, Any], updates: dict[str, Any], provider_in_effect: Any
) -> list[str]:
    """
    Return the keys of one layer that `updates` leaves behind at another provider.

    IMPORTANT: a base URL without its provider sends a key to a foreign host. An
    update that moves a layer to another provider and names no base URL would
    otherwise hand the old one to the new provider, both being of the same layer.

    The values of a layer that names no provider have served whichever provider
    was in effect, the environment's included, so that one is their owner.
    """
    before = layer.get("provider") or provider_in_effect
    after = updates.get("provider")
    if not before or not after:
        return []
    if normalize_provider_id(str(before)) == normalize_provider_id(str(after)):
        return []
    return [key for key in _PROVIDER_BOUND_KEYS if key in layer and key not in updates]


def _belongs_to_provider(
    key: str,
    effective: dict[str, Any],
    sources: dict[str, str],
    provider_by_layer: dict[str, Any],
) -> bool:
    """
    Whether the effective value of `key` was meant for the effective provider.

    It belongs unless a higher layer sets another provider than the one named in
    the value's own layer. A layer that names no provider keeps its value,
    because the owner is unknown.
    """
    if _LAYER_RANK[sources[key]] >= _LAYER_RANK[sources["provider"]]:
        return True
    owner = provider_by_layer.get(sources[key])
    if not owner:
        return True
    return normalize_provider_id(str(owner)) == normalize_provider_id(
        str(effective["provider"])
    )


def get_effective_config(
    tenant_id: Optional[str] = None,
) -> Tuple[Dict[str, Any], Dict[str, str]]:
    active_tenant = resolve_active_tenant_id(tenant_id)
    file_blob = _load_file_config()
    file_config = tenant_llm_config_view(file_blob, active_tenant)
    runtime_overrides = get_runtime_overrides(active_tenant)

    ordered_keys = list(LLM_KEY_ORDER) + [
        key for key in sorted(ALLOWED_LLM_KEYS) if key not in ENV_MAPPINGS
    ]
    effective, sources = resolve_layered_config(
        ordered_keys=ordered_keys,
        defaults=DEFAULTS["llm"],
        persisted=file_config,
        runtime_overrides=runtime_overrides,
        env_getter=_get_env_value,
        normalize_value=normalize_llm_layer_value,
    )
    # IMPORTANT: a base URL without its provider sends a key to a foreign host,
    # and a model name means something else, or nothing, at another provider.
    # Never hand out a value that was saved for another one.
    provider_by_layer = {
        SOURCE_PERSISTED: file_config.get("provider"),
        SOURCE_RUNTIME_OVERRIDE: runtime_overrides.get("provider"),
    }
    for key, empty in (("base_url", ""), ("model", ""), ("fallback_models", [])):
        if effective.get(key) and not _belongs_to_provider(
            key, effective, sources, provider_by_layer
        ):
            effective[key] = empty
            sources[key] = "default"
    if not effective.get("model"):
        # This is the one place that decides the model of a provider.
        provider = normalize_provider_id(str(effective.get("provider") or ""))
        effective["model"] = DEFAULT_MODEL_BY_PROVIDER.get(provider, "default")
        sources["model"] = "default"
    return effective, sources


def get_settings_schema() -> dict:
    return get_settings_schema_map()


def get_runtime_guardrails() -> Dict[str, Any]:
    return get_runtime_guardrails_snapshot()


def validate_config_update(updates: Dict[str, Any]) -> Tuple[Dict[str, Any], list]:
    return _validate_config_update_impl(
        updates,
        validate_url=validate_outbound_url,
        ssrf_error_type=SSRFError,
    )


def update_config(
    updates: Dict[str, Any], tenant_id: Optional[str] = None
) -> Tuple[bool, list]:
    sanitized, errors = validate_config_update(updates)
    if errors:
        return False, errors

    if not sanitized:
        return True, []

    tenant_id = resolve_active_tenant_id(tenant_id)
    # Read before anything is written: the owner of an unnamed layer's values.
    in_effect = get_effective_config(tenant_id)[0].get("provider")
    file_config = _load_file_config()
    if tenant_id == DEFAULT_TENANT_ID:
        if "llm" not in file_config:
            file_config["llm"] = {}
        target = file_config["llm"]
    else:
        tenants = file_config.get("tenants")
        if not isinstance(tenants, dict):
            tenants = {}
            file_config["tenants"] = tenants
        tenant_cfg = tenants.get(tenant_id)
        if not isinstance(tenant_cfg, dict):
            tenant_cfg = {}
            tenants[tenant_id] = tenant_cfg
        if "llm" not in tenant_cfg or not isinstance(tenant_cfg.get("llm"), dict):
            tenant_cfg["llm"] = {}
        target = tenant_cfg["llm"]

    for key in _left_by_provider_change(target, sanitized, in_effect):
        del target[key]
    for key, value in sanitized.items():
        target[key] = _merge_config_value(target.get(key), value, key=key)

    if _save_file_config(file_config):
        logger.info("Updated config: %s (tenant=%s)", list(sanitized.keys()), tenant_id)
        return True, []
    return False, ["Failed to save config file"]


def get_config() -> RuntimeConfig:
    return build_runtime_config_snapshot(
        get_effective_config=get_effective_config,
        get_runtime_guardrails_snapshot=get_runtime_guardrails_snapshot,
        env_flag=_env_flag,
        get_admin_token=get_admin_token,
    )
