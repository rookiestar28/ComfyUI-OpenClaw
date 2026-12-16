"""
R99 Audit Service.
Standardized, append-only audit events for sensitive operations.
"""

import hmac
import json
import logging
import os
import secrets
import tempfile
import threading
import time
import uuid
from contextlib import suppress
from typing import Any, Dict, Optional, Tuple

from .audit_pipeline import (
    AuditVerificationIssue,
    AuditVerificationResult,
    LocalFileAuditSink,
    read_last_entry_hash_from_chain,
)
from .audit_pipeline import verify_audit_chain as verify_audit_chain_impl
from .env_aliases import get_env_value
from .redaction import redact_json, stable_redaction_tag

logger = logging.getLogger("ComfyUI-OpenClaw.services.audit")

_TRUTHY = {"1", "true", "yes", "on"}
_AUDIT_MAX_BYTES_DEFAULT = 5 * 1024 * 1024
_AUDIT_BACKUPS_DEFAULT = 3
_AUDIT_CHAIN_KEY: Optional[bytes] = None
# Key resolution is serialized: a thread that lost the create race must never read the
# winner's half-written file and settle on a key of its own.
_AUDIT_CHAIN_KEY_LOCK = threading.Lock()
# Empty while the key is healthy, otherwise the code of the degraded state in effect.
_AUDIT_CHAIN_KEY_STATE = ""
# Codes already logged by this process, so a broken key file is reported once.
_LOGGED_AUDIT_KEY_CODES: set[str] = set()
_KEY_CODE_INVALID = "audit_chain_key_invalid"
_KEY_CODE_UNREADABLE = "audit_chain_key_unreadable"
_KEY_CODE_UNPERSISTED = "audit_chain_key_unpersisted"
_KEY_STATUS_CODES = {
    "invalid": _KEY_CODE_INVALID,
    "unreadable": _KEY_CODE_UNREADABLE,
    "missing": _KEY_CODE_UNPERSISTED,
}


def _default_audit_log_path() -> str:
    # Keep this lazy/fault-tolerant for unit tests that patch import topology.
    try:
        from .state_dir import get_state_dir
    except Exception:
        try:
            from services.state_dir import get_state_dir  # type: ignore
        except Exception:
            get_state_dir = None
    if get_state_dir:
        return os.path.join(get_state_dir(), "audit.log")
    return "audit.log"


AUDIT_LOG_PATH = get_env_value("OPENCLAW_AUDIT_LOG_PATH") or _default_audit_log_path()


def _default_audit_chain_key_path() -> str:
    override = get_env_value("OPENCLAW_AUDIT_CHAIN_KEY_PATH")
    if override:
        return override
    return f"{AUDIT_LOG_PATH}.key"


def _env_int(primary: str, legacy: str, default: int) -> int:
    raw = get_env_value(primary, aliases=(legacy,))
    if raw is None:
        return default
    try:
        value = int(raw)
        return value if value >= 0 else default
    except Exception:
        return default


def _audit_limits() -> Tuple[int, int]:
    max_bytes = _env_int(
        "OPENCLAW_AUDIT_MAX_BYTES",
        "MOLTBOT_AUDIT_MAX_BYTES",
        _AUDIT_MAX_BYTES_DEFAULT,
    )
    backups = _env_int(
        "OPENCLAW_AUDIT_MAX_BACKUPS",
        "MOLTBOT_AUDIT_MAX_BACKUPS",
        _AUDIT_BACKUPS_DEFAULT,
    )
    return max_bytes, backups


def _json_safe(value: Any) -> Any:
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, dict):
        out: Dict[str, Any] = {}
        for k, v in value.items():
            out[str(k)] = _json_safe(v)
        return out
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v) for v in value]
    return str(value)


def _resolve_trace_id(details: Dict[str, Any]) -> str:
    if isinstance(details.get("trace_id"), str) and details.get("trace_id"):
        return details["trace_id"]
    # IMPORTANT: keep request headers out of audit persistence. CodeQL still treats
    # auth-bearing request objects as sensitive sources even when only trace headers
    # are read from them.
    return uuid.uuid4().hex


def _sanitize_audit_details(details: Optional[Dict[str, Any]]) -> Any:
    safe_details = _json_safe(details or {})
    if isinstance(safe_details, dict):
        sanitized = dict(safe_details)
        actor_ip = sanitized.pop("actor_ip", None)
        if actor_ip is not None:
            # IMPORTANT: keep network provenance correlatable without storing raw client IPs.
            sanitized["actor_ip_tag"] = stable_redaction_tag(actor_ip, label="ip")
        return redact_json(sanitized)
    return redact_json(safe_details)


def _read_persisted_audit_chain_key(key_path: str) -> tuple[str, bytes]:
    """Classify the key file as ok, missing, invalid or unreadable (never raises)."""
    try:
        with open(key_path, encoding="utf-8") as handle:
            persisted = handle.read().strip()
    except (FileNotFoundError, NotADirectoryError):
        return "missing", b""
    except UnicodeDecodeError:
        return "invalid", b""
    except OSError:
        return "unreadable", b""
    try:
        key = bytes.fromhex(persisted)
    except ValueError:
        return "invalid", b""
    # No length rule on purpose: any non-empty hex key that was accepted before still is.
    return ("ok", key) if key else ("invalid", b"")


def _create_audit_chain_key_exclusively(key_path: str, key_hex: str) -> bool:
    """Create key_path only if absent; True when this call created it."""
    try:
        descriptor = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        return False
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(key_hex)
    except OSError:
        # Never leave an empty file behind that would read as an invalid key later.
        with suppress(OSError):
            os.unlink(key_path)
        raise
    return True


def _publish_audit_chain_key(key_path: str, key_hex: str) -> bool:
    """Publish a complete key file atomically; True when this call created key_path."""
    directory = os.path.dirname(os.path.abspath(key_path))
    os.makedirs(directory, exist_ok=True)
    descriptor, temp_path = tempfile.mkstemp(
        prefix=".audit-key-", suffix=".tmp", dir=directory
    )
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(key_hex)
            handle.flush()
            os.fsync(handle.fileno())
        with suppress(OSError):
            os.chmod(temp_path, 0o600)
        try:
            # os.link fails if the name exists, so the file appears complete or not at all.
            os.link(temp_path, key_path)
        except FileExistsError:
            return False
        except OSError:
            # Hard links are unsupported here (for example FAT or some network shares).
            return _create_audit_chain_key_exclusively(key_path, key_hex)
        return True
    finally:
        with suppress(OSError):
            os.unlink(temp_path)


def _degraded_audit_chain_key(code: str, key: bytes) -> bytes:
    """Keep the audit trail alive with an in-process key and report the reason once."""
    global _AUDIT_CHAIN_KEY_STATE
    _AUDIT_CHAIN_KEY_STATE = code
    if code not in _LOGGED_AUDIT_KEY_CODES:
        _LOGGED_AUDIT_KEY_CODES.add(code)
        # Code only: no key bytes, no path and no exception text in the log line.
        logger.error("Audit chain key degraded, using an in-process key: %s", code)
    return key


def _create_audit_chain_key(key_path: str) -> bytes:
    generated = secrets.token_bytes(32)
    try:
        created = _publish_audit_chain_key(key_path, generated.hex())
    except OSError:
        return _degraded_audit_chain_key(_KEY_CODE_UNPERSISTED, generated)
    if created:
        return generated
    # Another writer published first: adopt its complete key.
    status, key = _read_persisted_audit_chain_key(key_path)
    if status == "ok":
        return key
    return _degraded_audit_chain_key(_KEY_STATUS_CODES[status], generated)


def _resolve_audit_chain_key() -> bytes:
    global _AUDIT_CHAIN_KEY_STATE
    _AUDIT_CHAIN_KEY_STATE = ""
    raw = get_env_value("OPENCLAW_AUDIT_CHAIN_KEY")
    if raw:
        return raw.encode("utf-8")

    key_path = _default_audit_chain_key_path()
    status, key = _read_persisted_audit_chain_key(key_path)
    if status == "ok":
        return key
    if status == "missing":
        return _create_audit_chain_key(key_path)
    return _degraded_audit_chain_key(_KEY_STATUS_CODES[status], secrets.token_bytes(32))


def _get_audit_chain_key() -> bytes:
    # CRITICAL: the audit chain key must stay stable across restarts or rotated-chain
    # verification becomes impossible after the first reboot, and this function must
    # return a key on every path. Two former failure paths broke that, and a tempting
    # "simplification" brings them back:
    # - an empty or half-written key file made the loser of the create race settle on a
    #   key that was never persisted, so every restart used a different key;
    # - a corrupt key file raised ValueError out of here, and _write_audit_entry then
    #   dropped every audit event with only an error log.
    # An existing key file is evidence: it is never overwritten or deleted. Do not widen
    # the validity rule (no length check) or add a raise: keys that load today must keep
    # loading, and an unusable file must degrade to an in-process key, never to silence.
    global _AUDIT_CHAIN_KEY
    cached = _AUDIT_CHAIN_KEY
    if cached is not None:
        return cached
    with _AUDIT_CHAIN_KEY_LOCK:
        resolved = _AUDIT_CHAIN_KEY
        if resolved is None:
            resolved = _resolve_audit_chain_key()
            _AUDIT_CHAIN_KEY = resolved
        return resolved


def audit_chain_key_status() -> str:
    """Return the degraded chain key state as a code, or "" while the key is healthy.

    Read-only on purpose: it never creates, repairs or deletes the key file and never
    resolves the key, so a status page or a verifier cannot change what it reports on.
    """
    # GUARD: a key already resolved in this process is the one in use, so its recorded state
    # wins over what the file looks like now (a file repaired later does not repair this
    # process, and a file broken later does not break it). Only an unresolved process falls
    # back to the file probe. "unpersisted" exists only as in-process state: a missing file
    # is healthy-in-waiting here, because nothing has tried to write the key yet.
    if _AUDIT_CHAIN_KEY is not None:
        return _AUDIT_CHAIN_KEY_STATE
    if get_env_value("OPENCLAW_AUDIT_CHAIN_KEY"):
        return ""
    try:
        status, _ = _read_persisted_audit_chain_key(_default_audit_chain_key_path())
    except (OSError, ValueError):
        # An unusable key path (for example one holding a NUL byte) is an unreadable key.
        return _KEY_CODE_UNREADABLE
    if status in ("invalid", "unreadable"):
        return _KEY_STATUS_CODES[status]
    return ""


def _chain_hash(prev_hash: str, entry: Dict[str, Any]) -> str:
    payload = json.dumps(
        entry, sort_keys=True, separators=(",", ":"), ensure_ascii=True
    )
    # IMPORTANT: keep the append-only chain keyed, but avoid direct hashlib password
    # sinks here. CodeQL accepts the stdlib HMAC helper more reliably for audit data.
    return hmac.digest(
        _get_audit_chain_key(),
        f"{prev_hash}|{payload}".encode("utf-8"),
        "sha256",
    ).hex()


def _build_audit_sink(path: str) -> LocalFileAuditSink:
    max_bytes, backups = _audit_limits()
    return LocalFileAuditSink(
        path=path,
        max_bytes=max_bytes,
        backups=backups,
        chain_hash=_chain_hash,
    )


def _rotate_if_needed(path: str) -> None:
    try:
        _build_audit_sink(path).rotate_if_needed()
    except Exception as exc:
        logger.error("Audit rotation failed: %s", exc)


def _read_last_entry_hash(path: str) -> str:
    return read_last_entry_hash_from_chain(path)


_LAST_HASH: Optional[str] = None
_AUDIT_WRITE_LOCK = threading.Lock()


def _write_audit_entry(entry: Dict[str, Any]) -> None:
    global _LAST_HASH
    sink = _build_audit_sink(AUDIT_LOG_PATH)
    # CRITICAL: keep tail-resolution -> rotate -> append -> cache update atomic so
    # restarts and file rotations cannot fork the retained audit chain.
    with _AUDIT_WRITE_LOCK:
        try:
            _LAST_HASH = sink.append_entry(entry, last_hash=_LAST_HASH)
        except Exception as exc:
            logger.error("Failed to write audit entry: %s", exc)


def _persistable_audit_entry(
    *,
    action: str,
    target: str,
    outcome: str,
    status_code: int,
    source: str,
    trace_id: str,
    details: Any,
) -> Dict[str, Any]:
    # IMPORTANT: persist only non-credential audit dimensions. Even boolean/token
    # presence derived fields keep residual CodeQL sensitive-storage alerts alive.
    return {
        "ts": time.time(),
        "source": str(source or "openclaw"),
        "trace_id": str(trace_id or uuid.uuid4().hex),
        "action": str(action or ""),
        "target": str(target or ""),
        "outcome": str(outcome or ""),
        "status_code": int(status_code),
        "details": redact_json(_json_safe(details)),
    }


def _emit_modern(
    *,
    action: str,
    target: str,
    outcome: str,
    token_info: Optional[Any] = None,
    status_code: int = 0,
    details: Optional[Dict[str, Any]] = None,
    request: Optional[Any] = None,
    source: str = "openclaw",
) -> Dict[str, Any]:
    details_dict = _sanitize_audit_details(details or {})
    trace_id = _resolve_trace_id(details_dict if isinstance(details_dict, dict) else {})
    entry = _persistable_audit_entry(
        action=action,
        target=target,
        outcome=outcome,
        status_code=int(status_code),
        source=source,
        trace_id=trace_id,
        details=details_dict,
    )
    _write_audit_entry(entry)
    logger.info(
        "AUDIT action=%s outcome=%s",
        action,
        outcome,
    )
    return entry


def _emit_legacy(
    event_type: str,
    actor_ip: str,
    ok: bool,
    provider: Optional[str] = None,
    error: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    details = {"actor_ip_tag": stable_redaction_tag(actor_ip, label="ip")}
    if provider:
        details["provider"] = provider
    if error:
        details["error"] = error
    if metadata:
        details["metadata"] = metadata
    return _emit_modern(
        action=event_type,
        target=provider or "settings",
        outcome="allow" if ok else "error",
        status_code=200 if ok else 500,
        details=details,
    )


def emit_audit_event(*args, **kwargs) -> Dict[str, Any]:
    """
    Backward-compatible audit API.

    Modern signature:
    - action, target, outcome, token_info=None, status_code=0, details=None, request=None

    Legacy signature:
    - event_type, actor_ip, ok, provider=None, error=None, metadata=None
    """
    if "action" in kwargs or "target" in kwargs or "outcome" in kwargs:
        return _emit_modern(
            action=kwargs.get("action", ""),
            target=kwargs.get("target", ""),
            outcome=kwargs.get("outcome", ""),
            token_info=kwargs.get("token_info"),
            status_code=kwargs.get("status_code", 0),
            details=kwargs.get("details"),
            request=kwargs.get("request"),
            source=kwargs.get("source", "openclaw"),
        )

    if len(args) >= 3 and isinstance(args[0], str) and isinstance(args[2], bool):
        event_type = args[0]
        actor_ip = str(args[1])
        ok = bool(args[2])
        provider = args[3] if len(args) > 3 else kwargs.get("provider")
        error = args[4] if len(args) > 4 else kwargs.get("error")
        metadata = args[5] if len(args) > 5 else kwargs.get("metadata")
        return _emit_legacy(event_type, actor_ip, ok, provider, error, metadata)

    raise TypeError("Unsupported emit_audit_event signature")


def audit_config_write(actor_ip: str, ok: bool, error: Optional[str] = None) -> None:
    # CRITICAL: keep convenience wrappers single-emit to avoid duplicate audit noise.
    emit_audit_event(
        action="config.update",
        target="config.json",
        outcome="allow" if ok else "error",
        status_code=200 if ok else 400,
        details=(
            {"actor_ip_tag": stable_redaction_tag(actor_ip, label="ip"), "error": error}
            if error
            else {"actor_ip_tag": stable_redaction_tag(actor_ip, label="ip")}
        ),
    )


def audit_secret_write(
    actor_ip: str, provider: str, ok: bool, error: Optional[str] = None
) -> None:
    emit_audit_event(
        action="secrets.write",
        target=provider,
        outcome="allow" if ok else "error",
        status_code=200 if ok else 500,
        details=(
            {
                "actor_ip_tag": stable_redaction_tag(actor_ip, label="ip"),
                "provider": provider,
                "error": error,
            }
            if error
            else {
                "actor_ip_tag": stable_redaction_tag(actor_ip, label="ip"),
                "provider": provider,
            }
        ),
    )


def audit_secret_delete(
    actor_ip: str, provider: str, ok: bool, error: Optional[str] = None
) -> None:
    emit_audit_event(
        action="secrets.delete",
        target=provider,
        outcome="allow" if ok else "error",
        status_code=200 if ok else 404,
        details=(
            {
                "actor_ip_tag": stable_redaction_tag(actor_ip, label="ip"),
                "provider": provider,
                "error": error,
            }
            if error
            else {
                "actor_ip_tag": stable_redaction_tag(actor_ip, label="ip"),
                "provider": provider,
            }
        ),
    )


def audit_llm_test(actor_ip: str, ok: bool, error: Optional[str] = None) -> None:
    emit_audit_event(
        action="llm.test_connection",
        target="llm",
        outcome="allow" if ok else "error",
        status_code=200 if ok else 500,
        details=(
            {"actor_ip_tag": stable_redaction_tag(actor_ip, label="ip"), "error": error}
            if error
            else {"actor_ip_tag": stable_redaction_tag(actor_ip, label="ip")}
        ),
    )


def verify_audit_chain(path: Optional[str] = None) -> AuditVerificationResult:
    result = verify_audit_chain_impl(path or AUDIT_LOG_PATH, chain_hash=_chain_hash)
    # GUARD: read the key state only after the verification ran. The first _chain_hash call
    # resolves the key, so asking earlier would report a process that has not resolved it yet
    # as healthy. Failing closed is deliberate: a chain checked under an in-process key proves
    # nothing about the persisted key, so a degraded key must never read as a clean PASS.
    state = audit_chain_key_status()
    if state:
        result.chain_key_state = state
        result.ok = False
        result.issues.append(
            AuditVerificationIssue(
                code="audit_chain_key_degraded",
                file_path="",
                line_number=0,
                message=(
                    f"Audit chain key is degraded: {state}. "
                    "A verification result cannot establish integrity."
                ),
            )
        )
    return result
