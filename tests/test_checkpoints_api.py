import os
import shutil
import tempfile
import unittest
from unittest.mock import patch

try:
    from aiohttp import web
    from aiohttp.test_utils import AioHTTPTestCase, unittest_run_loop
    from yarl import URL
except Exception:  # pragma: no cover
    web = None  # type: ignore
    URL = None  # type: ignore
    AioHTTPTestCase = unittest.TestCase  # type: ignore

    def unittest_run_loop(fn):  # type: ignore
        return fn


from api.checkpoints_handler import (
    create_checkpoint_handler,
    delete_checkpoint_handler,
    get_checkpoint_handler,
    list_checkpoints_handler,
)
from services import checkpoints as checkpoints_mod


@unittest.skipIf(web is None, "aiohttp not installed")
class TestCheckpointsAPI(AioHTTPTestCase):
    def setUp(self):
        super().setUp()
        self._tmp_root = tempfile.mkdtemp(prefix="openclaw_checkpoints_api_")
        self._orig_dir = checkpoints_mod.CHECKPOINTS_DIR
        checkpoints_mod.CHECKPOINTS_DIR = os.path.join(self._tmp_root, "checkpoints")
        os.makedirs(checkpoints_mod.CHECKPOINTS_DIR, exist_ok=True)

    def tearDown(self):
        checkpoints_mod.CHECKPOINTS_DIR = self._orig_dir
        shutil.rmtree(self._tmp_root, ignore_errors=True)
        super().tearDown()

    async def get_application(self):
        app = web.Application()
        app.router.add_get("/openclaw/checkpoints", list_checkpoints_handler)
        app.router.add_post("/openclaw/checkpoints", create_checkpoint_handler)
        app.router.add_get("/openclaw/checkpoints/{id}", get_checkpoint_handler)
        app.router.add_delete("/openclaw/checkpoints/{id}", delete_checkpoint_handler)
        return app

    @patch("api.checkpoints_handler.check_rate_limit", return_value=True)
    @patch("api.checkpoints_handler.require_admin_token", return_value=(True, None))
    @unittest_run_loop
    async def test_crud_happy_path(self, _mock_admin, _mock_rl):
        # Create
        workflow = {"1": {"class_type": "Node", "inputs": {}}}
        resp = await self.client.post(
            "/openclaw/checkpoints", json={"name": "t1", "workflow": workflow}
        )
        self.assertEqual(resp.status, 201)
        body = await resp.json()
        self.assertTrue(body["ok"])
        cid = body["checkpoint"]["id"]

        # List
        resp = await self.client.get("/openclaw/checkpoints")
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertTrue(body["ok"])
        self.assertTrue(any(x["id"] == cid for x in body["checkpoints"]))

        # Get
        resp = await self.client.get(f"/openclaw/checkpoints/{cid}")
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertTrue(body["ok"])
        self.assertEqual(body["checkpoint"]["id"], cid)
        self.assertEqual(body["checkpoint"]["workflow"], workflow)

        # Delete
        resp = await self.client.delete(f"/openclaw/checkpoints/{cid}")
        self.assertEqual(resp.status, 200)
        body = await resp.json()
        self.assertTrue(body["ok"])

        # Gone
        resp = await self.client.get(f"/openclaw/checkpoints/{cid}")
        self.assertEqual(resp.status, 404)

    @patch("api.checkpoints_handler.check_rate_limit", return_value=True)
    @patch(
        "api.checkpoints_handler.require_admin_token",
        return_value=(False, "invalid_admin_token"),
    )
    @unittest_run_loop
    async def test_auth_denied(self, _mock_admin, _mock_rl):
        resp = await self.client.get("/openclaw/checkpoints")
        self.assertEqual(resp.status, 403)

    @patch("api.checkpoints_handler.check_rate_limit", return_value=True)
    @patch("api.checkpoints_handler.require_admin_token", return_value=(True, None))
    @unittest_run_loop
    async def test_hostile_ids_never_reach_files(self, _mock_admin, _mock_rl):
        """Ids are normalised as UUIDs, so no separator, drive, stream or link
        trick can name a file outside the checkpoint directory.

        The victim files sit next to (not inside) the checkpoint directory, in the
        test's own temporary directory.
        """
        victim_meta = os.path.join(self._tmp_root, "victim.meta.json")
        victim_flow = os.path.join(self._tmp_root, "victim.workflow.json")
        for path in (victim_meta, victim_flow):
            with open(path, "w", encoding="utf-8") as handle:
                handle.write('{"keep": true}')
        before = {path: open(path, "rb").read() for path in (victim_meta, victim_flow)}

        encoded_ids = [
            "..%2Fvictim",
            "..%5Cvictim",
            "%2E%2E%2Fvictim",
            "..%2F..%2Fvictim",
            "%2Fvictim",
            "C%3A%5Cvictim",
            "C%3Avictim",
            "victim%3A%3A%24DATA",
            "%5C%5Chost%5Cshare%5Cvictim",
            "%5C%5C%3F%5CC%3A%5Cvictim",
            "NUL",
            "con.backup",
            "x" * 300,
            "%00",
        ]
        # Control: the decoded value really reaches the handler (a 404 produced by the
        # router would make this test pass for the wrong reason).
        with patch(
            "api.checkpoints_handler.get_checkpoint",
            wraps=checkpoints_mod.get_checkpoint,
        ) as spy:
            await self.client.get(
                URL("/openclaw/checkpoints/..%2Fvictim", encoded=True)
            )
        self.assertEqual([c.args[0] for c in spy.call_args_list], ["../victim"])

        for item_id in encoded_ids:
            for method in ("get", "delete"):
                with self.subTest(item_id=item_id, method=method):
                    url = URL("/openclaw/checkpoints/" + item_id, encoded=True)
                    resp = await getattr(self.client, method)(url)
                    self.assertIn(resp.status, (404, 400, 500))
                    self.assertNotEqual(resp.status, 200)
        for path, data in before.items():
            self.assertEqual(open(path, "rb").read(), data)

        # Service level, with the raw (decoded) values a handler would pass on.
        for raw in (
            "../victim",
            "..\\victim",
            os.path.join(self._tmp_root, "victim"),
            "victim.json::$DATA",
            "bad\x00id",
            "",
        ):
            with self.subTest(raw=raw):
                self.assertIsNone(checkpoints_mod.get_checkpoint(raw))
                self.assertFalse(checkpoints_mod.delete_checkpoint(raw))
        for path, data in before.items():
            self.assertEqual(open(path, "rb").read(), data)
