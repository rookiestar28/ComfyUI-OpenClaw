"""
Preset Storage Service (F22).
Local-first, JSON-based storage.
"""

import json
import logging
from pathlib import Path
from typing import Dict, List, Optional

from ..paths import InvalidStorageIdError, get_presets_dir, storage_file_path
from ..tenant_context import (
    DEFAULT_TENANT_ID,
    is_multi_tenant_enabled,
    normalize_tenant_id,
)
from .models import Preset

logger = logging.getLogger("ComfyUI-OpenClaw.services.presets")


class PresetStore:
    """
    Manages persistence of Presets.
    """

    def __init__(self, storage_dir: Optional[Path] = None):
        self.storage_dir = storage_dir or get_presets_dir()

    def _get_path(self, preset_id: str) -> Path:
        # Raises InvalidStorageIdError for an id that is not a plain file name segment.
        return storage_file_path(self.storage_dir, preset_id)

    def _resolve_tenant_id(self, tenant_id: Optional[str]) -> Optional[str]:
        if not is_multi_tenant_enabled():
            return None
        try:
            return normalize_tenant_id(tenant_id or DEFAULT_TENANT_ID)
        except Exception:
            return DEFAULT_TENANT_ID

    def _is_visible_to_tenant(self, preset: Preset, tenant_id: Optional[str]) -> bool:
        resolved = self._resolve_tenant_id(tenant_id)
        if resolved is None:
            return True
        return preset.tenant_id == resolved

    def list_presets(
        self,
        category: Optional[str] = None,
        tag: Optional[str] = None,
        tenant_id: Optional[str] = None,
    ) -> List[Preset]:
        """List all presets, optionally filtered."""
        presets = []
        try:
            for file_path in self.storage_dir.glob("*.json"):
                try:
                    p = self._load_file(file_path)
                    if p:
                        if not self._is_visible_to_tenant(p, tenant_id):
                            continue
                        if category and p.category != category:
                            continue
                        if tag and tag not in p.tags:
                            continue
                        presets.append(p)
                except Exception as e:
                    logger.warning(f"Failed to load preset {file_path}: {e}")
        except OSError as e:
            logger.error(f"Failed to list presets dir: {e}")
            return []

        # Sort by updated_at desc
        presets.sort(key=lambda x: x.updated_at, reverse=True)
        return presets

    def get_preset(
        self, preset_id: str, tenant_id: Optional[str] = None
    ) -> Optional[Preset]:
        """Get a specific preset."""
        try:
            path = self._get_path(preset_id)
        except InvalidStorageIdError:
            return None
        if not path.exists():
            return None
        preset = self._load_file(path)
        if preset is None:
            return None
        if not self._is_visible_to_tenant(preset, tenant_id):
            return None
        return preset

    def save_preset(self, preset: Preset) -> bool:
        """Save/Update a preset."""
        try:
            preset.tenant_id = normalize_tenant_id(
                getattr(preset, "tenant_id", DEFAULT_TENANT_ID),
                field_name="tenant_id",
            )
        except Exception:
            preset.tenant_id = DEFAULT_TENANT_ID
        try:
            path = self._get_path(preset.id)
        except InvalidStorageIdError:
            logger.error("Refused to save a preset with an invalid id")
            return False
        try:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(preset.to_dict(), f, indent=2, ensure_ascii=False)
            logger.info(f"Saved preset {preset.id} ({preset.name})")
            return True
        except Exception as e:
            logger.error(f"Failed to save preset {preset.id}: {e}")
            return False

    def delete_preset(self, preset_id: str, tenant_id: Optional[str] = None) -> bool:
        """Delete a preset."""
        try:
            path = self._get_path(preset_id)
        except InvalidStorageIdError:
            return False
        if not path.exists():
            return False
        preset = self._load_file(path)
        if preset is not None and not self._is_visible_to_tenant(preset, tenant_id):
            return False
        try:
            path.unlink()
            logger.info(f"Deleted preset {preset_id}")
            return True
        except Exception as e:
            logger.error(f"Failed to delete preset {preset_id}: {e}")
            return False

    def _load_file(self, path: Path) -> Optional[Preset]:
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            return Preset.from_dict(data)
        except Exception:
            return None


# Singleton
preset_store = PresetStore()
