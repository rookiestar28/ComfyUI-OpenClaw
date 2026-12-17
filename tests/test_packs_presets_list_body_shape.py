"""The success bodies of the two Library list routes.

The Library tab reads them in one place (`readLibraryItems` in `web/tabs/library_tab_state.js`) and
chooses the shape by category: `GET /packs` answers an object `{"ok": true, "packs": [...]}` and
`GET /presets` answers a bare JSON array. A change to either body breaks that reader, so this test
fails first and names the contract. The failure bodies are pinned in
`tests/test_unexpected_failure_response_bodies.py`.
"""

from __future__ import annotations

import json
import shutil
import tempfile
import unittest
from typing import Any, List
from unittest.mock import MagicMock, patch

try:
    from aiohttp import web
    from aiohttp.test_utils import TestClient, TestServer
except Exception:  # pragma: no cover - minimal environments without aiohttp
    web = None  # type: ignore
    TestClient = None  # type: ignore
    TestServer = None  # type: ignore

_ADMIN_OK = (True, None)

_PACKS = [
    {"name": "anime-styles", "version": "1.2.0", "type": "preset", "author": "rookie"},
    {
        "name": "sdxl-portrait-flow",
        "version": "0.4.1",
        "type": "template",
        "author": "studio-team",
    },
]


async def _get(handler: Any, route: str) -> tuple[int, Any]:
    """Drive one handler on one route through a real aiohttp client; return status and parsed JSON."""
    app = web.Application()
    app.router.add_route("GET", route, handler)
    async with TestClient(TestServer(app)) as client:
        resp = await client.get(route)
        return resp.status, json.loads(await resp.text())


@unittest.skipIf(web is None, "aiohttp not installed")
class TestListBodyShapes(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        super().setUp()
        self._tmp = tempfile.mkdtemp(prefix="openclaw_list_shape_")

    def tearDown(self) -> None:
        shutil.rmtree(self._tmp, ignore_errors=True)
        super().tearDown()

    async def test_packs_list_answers_an_object_with_the_packs_in_order(self) -> None:
        from api.packs import PacksHandlers

        handlers = PacksHandlers(self._tmp)
        with (
            patch("api.packs.require_admin_token", return_value=_ADMIN_OK),
            patch.object(handlers.registry, "list_packs", return_value=list(_PACKS)),
        ):
            status, body = await _get(handlers.list_packs_handler, "/packs")
        self.assertEqual(status, 200)
        self.assertIsInstance(body, dict)
        self.assertEqual(body, {"ok": True, "packs": _PACKS})

    async def test_packs_list_without_packs_answers_an_empty_array_inside_the_object(
        self,
    ) -> None:
        from api.packs import PacksHandlers

        handlers = PacksHandlers(self._tmp)
        with (
            patch("api.packs.require_admin_token", return_value=_ADMIN_OK),
            patch.object(handlers.registry, "list_packs", return_value=[]),
        ):
            status, body = await _get(handlers.list_packs_handler, "/packs")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"ok": True, "packs": []})

    async def test_presets_list_answers_a_bare_array(self) -> None:
        from api.presets import PresetHandlers

        presets: List[Any] = []
        for name in ("Portrait base", "SDXL 832 x 1216"):
            preset = MagicMock()
            preset.to_dict.return_value = {"id": name.lower(), "name": name}
            presets.append(preset)

        with (
            patch("api.presets.require_admin_token", return_value=_ADMIN_OK),
            patch("api.presets.preset_store.list_presets", return_value=presets),
        ):
            status, body = await _get(PresetHandlers().list_presets, "/moltbot/presets")
        self.assertEqual(status, 200)
        self.assertIsInstance(body, list)
        self.assertEqual(
            body,
            [
                {"id": "portrait base", "name": "Portrait base"},
                {"id": "sdxl 832 x 1216", "name": "SDXL 832 x 1216"},
            ],
        )


if __name__ == "__main__":
    unittest.main()
