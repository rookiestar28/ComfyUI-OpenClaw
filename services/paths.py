"""
OpenClaw Path Configuration (legacy-compatible).
"""

import re
from pathlib import Path
from typing import Any

from .env_aliases import get_env_value
from .safe_io import PathTraversalError, resolve_under_root

# Base state directory (repo-local)
# Users can override via OPENCLAW_STATE_DIR (legacy: MOLTBOT_STATE_DIR).
_env_dir = get_env_value("OPENCLAW_STATE_DIR")
_default_new = Path("openclaw_state").resolve()
_default_legacy = Path("moltbot_state").resolve()

STATE_DIR = (
    Path(_env_dir).resolve()
    if _env_dir
    else (
        _default_legacy
        if (_default_legacy.exists() and not _default_new.exists())
        else _default_new
    )
)

# Legacy alias (do not remove: may be referenced externally)
MOLTBOT_STATE_DIR = STATE_DIR


def get_state_dir() -> Path:
    """Ensure state dir exists and return path."""
    if not STATE_DIR.exists():
        try:
            STATE_DIR.mkdir(parents=True, exist_ok=True)
        except OSError:
            # Fallback for permission issues? Or just fail.
            # Fail closed.
            pass
    return STATE_DIR


def get_presets_dir() -> Path:
    """Get Presets directory."""
    path = get_state_dir() / "presets"
    path.mkdir(parents=True, exist_ok=True)
    return path


# One id segment: letters, digits, dot, underscore, hyphen. Every id the stores issue (a UUID
# or `exp_`/`cmp_` plus hex) fits; the limit leaves room for older ids.
_STORAGE_ID_RE = re.compile(r"[A-Za-z0-9._-]+")
STORAGE_ID_MAX_LENGTH = 128
# Windows resolves these names, with or without an extension, to a device, not a file.
_WINDOWS_DEVICE_NAMES = frozenset(
    {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"}
    | {f"COM{n}" for n in range(1, 10)}
    | {f"LPT{n}" for n in range(1, 10)}
)


class InvalidStorageIdError(ValueError):
    """The id is not a plain file name segment; callers treat it as "not found"."""


def storage_file_path(
    storage_dir: Path | str, item_id: Any, suffix: str = ".json"
) -> Path:
    """Return the file that holds the stored item ``item_id`` under ``storage_dir``.

    GUARD: ``item_id`` is request-controlled (a route parameter, or an id read back from a
    stored document) and becomes part of a file name. aiohttp decodes an encoded separator
    inside one route segment (``..%2F..%2Fx`` reaches the handler as ``../../x``), and a
    backslash or a drive-qualified value needs no encoding on Windows, so building the path
    as ``storage_dir / f"{item_id}.json"`` reads, rewrites or deletes ``.json`` files outside
    the store. Do not drop the character allow-list or the final containment check: the
    allow-list refuses separators, drive letters and stream names, and
    ``resolve_under_root`` proves the result stays inside ``storage_dir``.

    Raises ``InvalidStorageIdError`` for any id that is not a plain segment.
    """
    if (
        not isinstance(item_id, str)
        or not item_id
        or len(item_id) > STORAGE_ID_MAX_LENGTH
        or item_id in (".", "..")
        or item_id.split(".", 1)[0].upper() in _WINDOWS_DEVICE_NAMES
        or _STORAGE_ID_RE.fullmatch(item_id) is None
    ):
        raise InvalidStorageIdError("invalid storage id")
    try:
        return Path(resolve_under_root(str(storage_dir), f"{item_id}{suffix}"))
    except (PathTraversalError, OSError, ValueError) as exc:
        raise InvalidStorageIdError("invalid storage id") from exc
