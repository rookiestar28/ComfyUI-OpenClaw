"""The success body of the snapshot list route.

The Explorer "Snapshots" view reads it in one place (`readSnapshotList` in `web/tabs/explorer_tab_state.js`):
`GET /openclaw/checkpoints` answers an object `{"ok": true, "checkpoints": [meta, ...]}`, newest first, where each
`meta` holds `id`, `name`, `description`, `timestamp` (epoch seconds, a float), `size_bytes` and `node_count`, and
never the workflow payload. A change to the body breaks that reader, so this test fails first and names the contract.
The existing `tests/test_checkpoints_api.py` covers the happy path but not the shape or the field types.
"""

from __future__ import annotations

import json
import os
import shutil
import tempfile
import time
import unittest
from typing import Any
from unittest.mock import patch

try:
    from aiohttp import web
    from aiohttp.test_utils import TestClient, TestServer
except Exception:  # pragma: no cover - minimal environments without aiohttp
    web = None  # type: ignore
    TestClient = None  # type: ignore
    TestServer = None  # type: ignore

_REQUIRED_FIELDS = (
    "id",
    "name",
    "description",
    "timestamp",
    "size_bytes",
    "node_count",
)


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


@unittest.skipIf(web is None, "aiohttp not installed")
class TestCheckpointsListBodyShape(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        super().setUp()
        from services import checkpoints as checkpoints_mod

        self._checkpoints = checkpoints_mod
        self._tmp = tempfile.mkdtemp(prefix="openclaw_checkpoints_shape_")
        self._orig_dir = checkpoints_mod.CHECKPOINTS_DIR
        checkpoints_mod.CHECKPOINTS_DIR = os.path.join(self._tmp, "checkpoints")
        os.makedirs(checkpoints_mod.CHECKPOINTS_DIR, exist_ok=True)

    def tearDown(self) -> None:
        self._checkpoints.CHECKPOINTS_DIR = self._orig_dir
        shutil.rmtree(self._tmp, ignore_errors=True)
        super().tearDown()

    async def _request(self, method: str, route: str, **kwargs: Any) -> tuple[int, Any]:
        """Drive the real handlers through a real aiohttp client; return status and parsed JSON."""
        from api.checkpoints_handler import (
            create_checkpoint_handler,
            list_checkpoints_handler,
        )

        app = web.Application()
        app.router.add_get("/openclaw/checkpoints", list_checkpoints_handler)
        app.router.add_post("/openclaw/checkpoints", create_checkpoint_handler)
        with (
            patch("api.checkpoints_handler.check_rate_limit", return_value=True),
            patch(
                "api.checkpoints_handler.require_admin_token", return_value=(True, None)
            ),
        ):
            async with TestClient(TestServer(app)) as client:
                resp = await client.request(method, route, **kwargs)
                return resp.status, json.loads(await resp.text())

    async def _create(self, **payload: Any) -> dict:
        status, body = await self._request(
            "POST", "/openclaw/checkpoints", json=payload
        )
        self.assertEqual(status, 201)
        return body["checkpoint"]

    async def test_an_empty_store_answers_an_empty_array_inside_the_object(
        self,
    ) -> None:
        status, body = await self._request("GET", "/openclaw/checkpoints")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"ok": True, "checkpoints": []})

    async def test_the_list_is_an_object_with_the_records_newest_first(self) -> None:
        workflow = {"1": {"class_type": "KSampler", "inputs": {}}}
        older = await self._create(name="Older", workflow=workflow, description="first")
        time.sleep(0.05)  # timestamps are float seconds; keep the two creations apart
        newer = await self._create(name="Newer", workflow=workflow)

        status, body = await self._request("GET", "/openclaw/checkpoints")
        self.assertEqual(status, 200)
        self.assertIsInstance(body, dict)
        self.assertIs(body["ok"], True)
        self.assertIsInstance(body["checkpoints"], list)
        self.assertEqual(
            [item["id"] for item in body["checkpoints"]], [newer["id"], older["id"]]
        )
        self.assertGreater(
            body["checkpoints"][0]["timestamp"], body["checkpoints"][1]["timestamp"]
        )

    async def test_each_record_has_the_fields_the_view_reads_and_no_workflow_payload(
        self,
    ) -> None:
        workflow = {
            "1": {"class_type": "CheckpointLoaderSimple", "inputs": {}},
            "2": {"class_type": "KSampler", "inputs": {}},
        }
        await self._create(name="Shape", workflow=workflow, description="two nodes")

        _status, body = await self._request("GET", "/openclaw/checkpoints")
        self.assertEqual(len(body["checkpoints"]), 1)
        item = body["checkpoints"][0]
        for field in _REQUIRED_FIELDS:
            self.assertIn(field, item)
        self.assertIsInstance(item["id"], str)
        self.assertEqual(item["name"], "Shape")
        self.assertEqual(item["description"], "two nodes")
        self.assertTrue(_is_number(item["timestamp"]), item["timestamp"])
        self.assertTrue(_is_number(item["size_bytes"]), item["size_bytes"])
        self.assertTrue(_is_number(item["node_count"]), item["node_count"])
        self.assertEqual(item["node_count"], 2)
        for payload_key in ("workflow", "prompt", "nodes"):
            self.assertNotIn(payload_key, item)

    async def test_an_unnamed_snapshot_is_stored_with_the_default_name(self) -> None:
        await self._create(workflow={"1": {"class_type": "KSampler", "inputs": {}}})

        _status, body = await self._request("GET", "/openclaw/checkpoints")
        self.assertEqual(body["checkpoints"][0]["name"], "Untitled Snapshot")


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
