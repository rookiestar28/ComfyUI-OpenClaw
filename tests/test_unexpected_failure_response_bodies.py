"""Unexpected failures must not put exception text into an HTTP response body.

Each case raises a random sentinel exception from inside one handler (through the dependency the
handler calls) and asserts, on the real aiohttp response:

* the status is the one the handler answers today,
* the sentinel is in neither the body nor any header,
* the body keeps the key set it has today (no key is added or removed),
* the field that carried the exception text now carries a stable lower-case code.

The sentinel contains a path-like tail on purpose: it can never be mistaken for a stable code.
"""

from __future__ import annotations

import ast
import json
import logging
import os
import re
import shutil
import tempfile
import textwrap
import unittest
import uuid
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple
from unittest.mock import patch

try:
    from aiohttp import FormData, web
    from aiohttp.test_utils import TestClient, TestServer
except Exception:  # pragma: no cover - minimal environments without aiohttp
    web = None  # type: ignore
    FormData = None  # type: ignore
    TestClient = None  # type: ignore
    TestServer = None  # type: ignore

_CODE_RE = re.compile(r"^[a-z][a-z0-9_]*$")


def _sentinel() -> str:
    return f"SENTINEL-{uuid.uuid4().hex}/secret/path"


class _RecordCapture(logging.Handler):
    """Keeps every log record handed to it, whatever the level."""

    def __init__(self) -> None:
        super().__init__(level=logging.DEBUG)
        self.records: list[logging.LogRecord] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.records.append(record)


@unittest.skipIf(web is None, "aiohttp not installed")
class _SentinelCase(unittest.IsolatedAsyncioTestCase):
    """Shared driver: one handler on one route, driven through a real aiohttp client."""

    async def _drive(
        self,
        handler: Any,
        method: str,
        route: str,
        path: Optional[str] = None,
        *,
        json_body: Any = None,
        data: Any = None,
        headers: Optional[Dict[str, str]] = None,
    ):
        app = web.Application()
        app.router.add_route(method, route, handler)
        # The records every logger emits while the request runs (propagated to the root logger),
        # so a case can assert what the server log kept of the failure.
        capture = _RecordCapture()
        root = logging.getLogger()
        root.addHandler(capture)
        self._records = capture.records
        try:
            async with TestClient(TestServer(app)) as client:
                resp = await client.request(
                    method,
                    path or route,
                    json=json_body,
                    data=data,
                    headers=headers,
                )
                text = await resp.text()
                return resp.status, text, dict(resp.headers)
        finally:
            root.removeHandler(capture)

    def _assert_type_logged(self, type_name: str) -> None:
        """The server log names the exception type: a traceback record or `error_type=<name>`."""
        for record in self._records:
            exc_info = record.exc_info
            if exc_info and exc_info[0] is not None:
                if exc_info[0].__name__ == type_name:
                    return
            if f"error_type={type_name}" in record.getMessage():
                return
        self.fail(
            f"no log record carries the exception type {type_name!r}: "
            f"{[record.getMessage() for record in self._records]}"
        )

    def _assert_clean(
        self,
        outcome: Any,
        sentinel: str,
        *,
        status: int,
        keys: Iterable[str],
        code_field: Optional[str] = "error",
        log_type: Optional[str] = "RuntimeError",
    ) -> Dict[str, Any]:
        got_status, text, headers = outcome
        if log_type is not None:
            self._assert_type_logged(log_type)
        self.assertEqual(got_status, status, text)
        self.assertNotIn(sentinel, text)
        for value in headers.values():
            self.assertNotIn(sentinel, value)
        body = json.loads(text)
        self.assertEqual(set(body), set(keys), text)
        if code_field is not None:
            self.assertRegex(str(body[code_field]), _CODE_RE, text)
        return body


_ADMIN_OK = (True, None)
_BODY_KEYS = {"ok", "error"}


class TestCheckpointHandlersSentinel(_SentinelCase):
    """Rows C013, C015, C016, C017 (`api/checkpoints_handler.py`)."""

    def _patches(self, name: str, sentinel: str):
        return (
            patch("api.checkpoints_handler.check_rate_limit", return_value=True),
            patch(
                "api.checkpoints_handler.require_admin_token", return_value=_ADMIN_OK
            ),
            patch(
                f"api.checkpoints_handler.{name}",
                side_effect=RuntimeError(sentinel),
            ),
        )

    async def _run(self, name, handler, method, route, path, **kw):
        sentinel = _sentinel()
        p1, p2, p3 = self._patches(name, sentinel)
        with p1, p2, p3:
            outcome = await self._drive(handler, method, route, path, **kw)
        self._assert_clean(outcome, sentinel, status=500, keys=_BODY_KEYS)

    async def test_c013_list_checkpoints(self):
        from api.checkpoints_handler import list_checkpoints_handler

        await self._run(
            "list_checkpoints",
            list_checkpoints_handler,
            "GET",
            "/openclaw/checkpoints",
            None,
        )

    async def test_c015_create_checkpoint(self):
        from api.checkpoints_handler import create_checkpoint_handler

        await self._run(
            "create_checkpoint",
            create_checkpoint_handler,
            "POST",
            "/openclaw/checkpoints",
            None,
            json_body={"name": "n", "workflow": {"1": {"class_type": "Node"}}},
        )

    async def test_c016_get_checkpoint(self):
        from api.checkpoints_handler import get_checkpoint_handler

        await self._run(
            "get_checkpoint",
            get_checkpoint_handler,
            "GET",
            "/openclaw/checkpoints/{id}",
            "/openclaw/checkpoints/abc",
        )

    async def test_c017_delete_checkpoint(self):
        from api.checkpoints_handler import delete_checkpoint_handler

        await self._run(
            "delete_checkpoint",
            delete_checkpoint_handler,
            "DELETE",
            "/openclaw/checkpoints/{id}",
            "/openclaw/checkpoints/abc",
        )


class TestPackHandlersSentinel(_SentinelCase):
    """Rows C049, C051, C052, C053 (`api/packs.py`)."""

    def setUp(self):
        super().setUp()
        self._tmp = tempfile.mkdtemp(prefix="openclaw_s_packs_")
        from api.packs import PacksHandlers

        self.handlers = PacksHandlers(self._tmp)

    def tearDown(self):
        shutil.rmtree(self._tmp, ignore_errors=True)
        super().tearDown()

    async def test_c049_list_packs(self):
        sentinel = _sentinel()
        with (
            patch("api.packs.require_admin_token", return_value=_ADMIN_OK),
            patch.object(
                self.handlers.registry, "list_packs", side_effect=RuntimeError(sentinel)
            ),
        ):
            outcome = await self._drive(
                self.handlers.list_packs_handler, "GET", "/packs"
            )
        self._assert_clean(outcome, sentinel, status=500, keys=_BODY_KEYS)

    async def test_c051_import_pack(self):
        sentinel = _sentinel()
        form = FormData()
        form.add_field("file", b"PK\x03\x04", filename="p.zip")
        with (
            patch("api.packs.require_admin_token", return_value=_ADMIN_OK),
            patch.object(
                self.handlers.registry,
                "install_pack",
                side_effect=RuntimeError(sentinel),
            ),
        ):
            outcome = await self._drive(
                self.handlers.import_pack_handler, "POST", "/packs/import", data=form
            )
        self._assert_clean(outcome, sentinel, status=500, keys=_BODY_KEYS)

    async def test_c052_delete_pack(self):
        sentinel = _sentinel()
        with (
            patch("api.packs.require_admin_token", return_value=_ADMIN_OK),
            patch.object(
                self.handlers.registry,
                "uninstall_pack",
                side_effect=RuntimeError(sentinel),
            ),
        ):
            outcome = await self._drive(
                self.handlers.delete_pack_handler,
                "DELETE",
                "/packs/{name}/{version}",
                "/packs/p/1.0.0",
            )
        self._assert_clean(outcome, sentinel, status=500, keys=_BODY_KEYS)

    async def test_c053_export_pack(self):
        sentinel = _sentinel()
        pack_dir = os.path.join(self._tmp, "p-dir")
        os.makedirs(pack_dir)
        with open(os.path.join(pack_dir, "manifest.json"), "w", encoding="utf-8") as fh:
            fh.write("{}")
        with (
            patch("api.packs.require_admin_token", return_value=_ADMIN_OK),
            patch.object(
                self.handlers.registry, "get_pack_path", return_value=pack_dir
            ),
            patch(
                "api.packs.PackArchive.create_pack_archive",
                side_effect=RuntimeError(sentinel),
            ),
        ):
            outcome = await self._drive(
                self.handlers.export_pack_handler,
                "GET",
                "/packs/export/{name}/{version}",
                "/packs/export/p/1.0.0",
            )
        self._assert_clean(outcome, sentinel, status=500, keys=_BODY_KEYS)


class TestPreflightHandlersSentinel(_SentinelCase):
    """Rows C055, C056 (`api/preflight_handler.py`); the body keeps `error` (a code) and `detail`."""

    async def test_c055_preflight(self):
        from api.preflight_handler import preflight_handler

        sentinel = _sentinel()
        with (
            patch("api.preflight_handler.check_rate_limit", return_value=True),
            patch("api.preflight_handler.require_admin_token", return_value=_ADMIN_OK),
            patch(
                "api.preflight_handler.run_preflight_check",
                side_effect=RuntimeError(sentinel),
            ),
        ):
            outcome = await self._drive(
                preflight_handler,
                "POST",
                "/openclaw/preflight",
                json_body={"prompt": {"1": {"class_type": "Node"}}},
            )
        body = self._assert_clean(
            outcome, sentinel, status=500, keys={"ok", "error", "detail"}
        )
        self.assertEqual(body["error"], "internal_error")

    async def test_c056_inventory(self):
        from api.preflight_handler import inventory_handler

        sentinel = _sentinel()
        with (
            patch("api.preflight_handler.check_rate_limit", return_value=True),
            patch("api.preflight_handler.require_admin_token", return_value=_ADMIN_OK),
            patch(
                "api.preflight_handler._get_node_class_mappings",
                side_effect=RuntimeError(sentinel),
            ),
        ):
            outcome = await self._drive(
                inventory_handler, "GET", "/openclaw/preflight/inventory"
            )
        body = self._assert_clean(
            outcome, sentinel, status=500, keys={"ok", "error", "detail"}
        )
        self.assertEqual(body["error"], "internal_error")


class TestTemplatesAndPresetsSentinel(_SentinelCase):
    """Rows C099 (`api/templates.py`) and C061 (`api/presets.py`)."""

    async def test_c099_templates_list(self):
        from api.templates import templates_list_handler

        sentinel = _sentinel()
        with (
            patch("api.templates.require_observability_access", return_value=_ADMIN_OK),
            patch("api.templates.check_rate_limit", return_value=True),
            patch(
                "api.templates.get_template_service", side_effect=RuntimeError(sentinel)
            ),
        ):
            outcome = await self._drive(
                templates_list_handler, "GET", "/openclaw/templates"
            )
        self._assert_clean(outcome, sentinel, status=500, keys=_BODY_KEYS)

    async def test_c061_create_preset(self):
        from api.presets import PresetHandlers

        sentinel = _sentinel()
        with (
            patch("api.presets.require_admin_token", return_value=_ADMIN_OK),
            patch("api.presets.Preset.new", side_effect=RuntimeError(sentinel)),
        ):
            outcome = await self._drive(
                PresetHandlers().create_preset,
                "POST",
                "/moltbot/presets",
                json_body={"name": "n", "content": "c"},
            )
        self._assert_clean(outcome, sentinel, status=500, keys={"error"})


class TestModelDiscoveryAndChatSentinel(_SentinelCase):
    """Rows C025, C026, C027, C028 (`api/config_model_handlers.py`) and C021 (`api/config_llm_handlers.py`)."""

    def setUp(self):
        super().setUp()
        from api.config import _MODEL_LIST_CACHE

        _MODEL_LIST_CACHE.clear()

    def _models_patches(self, fetch_error: BaseException, stale: Any):
        return (
            patch("api.config.check_rate_limit", return_value=True),
            patch("api.config.require_admin_token", return_value=_ADMIN_OK),
            patch(
                "api.config.get_effective_config",
                return_value=(
                    {"provider": "openai", "base_url": "https://api.openai.com"},
                    {},
                ),
            ),
            patch(
                "services.providers.keys.get_api_key_for_provider",
                return_value="sk-test",
            ),
            patch("api.config.fetch_remote_model_list", side_effect=fetch_error),
            patch("api.config.get_stale_cached_models", return_value=stale),
        )

    async def _models(self, fetch_error: BaseException, stale: Any):
        from contextlib import ExitStack

        from api.config import llm_models_handler

        with ExitStack() as stack:
            for item in self._models_patches(fetch_error, stale):
                stack.enter_context(item)
            return await self._drive(llm_models_handler, "GET", "/openclaw/llm/models")

    async def test_c026_upstream_http_error_without_cache(self):
        sentinel = _sentinel()
        outcome = await self._models(RuntimeError(f"HTTP 500 {sentinel}"), None)
        self._assert_clean(outcome, sentinel, status=502, keys=_BODY_KEYS)

    async def test_c025_stale_cache_warning_after_http_error(self):
        sentinel = _sentinel()
        outcome = await self._models(
            RuntimeError(f"HTTP 500 {sentinel}"), (0.0, ["cached-model"])
        )
        body = self._assert_clean(
            outcome,
            sentinel,
            status=200,
            keys={"ok", "tenant_id", "provider", "models", "cached", "warning"},
            code_field=None,
        )
        self.assertEqual(body["models"], ["cached-model"])
        self.assertTrue(body["cached"])

    async def test_c027_stale_cache_warning_after_unexpected_error(self):
        sentinel = _sentinel()
        outcome = await self._models(OSError(sentinel), (0.0, ["cached-model"]))
        body = self._assert_clean(
            outcome,
            sentinel,
            status=200,
            keys={"ok", "tenant_id", "provider", "models", "cached", "warning"},
            code_field=None,
            log_type="OSError",
        )
        self.assertEqual(body["models"], ["cached-model"])

    async def test_c028_unexpected_error_without_cache(self):
        sentinel = _sentinel()
        outcome = await self._models(OSError(sentinel), None)
        self._assert_clean(
            outcome, sentinel, status=500, keys=_BODY_KEYS, log_type="OSError"
        )

    async def test_c023_egress_check_failure_text(self):
        from contextlib import ExitStack

        from api.config import llm_models_handler

        sentinel = _sentinel()
        with ExitStack() as stack:
            for item in self._models_patches(RuntimeError("unused"), None):
                stack.enter_context(item)
            stack.enter_context(
                patch(
                    "api.config.validate_model_list_target",
                    side_effect=RuntimeError(sentinel),
                )
            )
            outcome = await self._drive(
                llm_models_handler, "GET", "/openclaw/llm/models"
            )
        body = self._assert_clean(
            outcome, sentinel, status=403, keys=_BODY_KEYS, code_field=None
        )
        # The fixed guidance stays: operators read it to learn which setting to change.
        self.assertIn("SSRF policy blocked", body["error"])
        self.assertIn("OPENCLAW_LLM_ALLOWED_HOSTS", body["error"])

    async def test_c024_ssrf_error_text(self):
        from services.safe_io import SSRFError

        sentinel = _sentinel()
        outcome = await self._models(SSRFError(f"blocked {sentinel}"), None)
        body = self._assert_clean(
            outcome,
            sentinel,
            status=403,
            keys=_BODY_KEYS,
            code_field=None,
            log_type="SSRFError",
        )
        self.assertIn("SSRF policy blocked", body["error"])

    async def test_c020_chat_value_error_text(self):
        from api.config import llm_chat_handler

        sentinel = _sentinel()

        class _Client:
            def complete(self, **_kwargs):
                raise ValueError(sentinel)

        with (
            patch("api.config.check_rate_limit", return_value=True),
            patch("api.config.require_admin_token", return_value=_ADMIN_OK),
            patch("api.config.get_admin_token", return_value="configured-token"),
            patch("api.config.LLMClient", _Client),
        ):
            outcome = await self._drive(
                llm_chat_handler,
                "POST",
                "/openclaw/llm/chat",
                json_body={"user_message": "hello"},
            )
        self._assert_clean(
            outcome, sentinel, status=400, keys=_BODY_KEYS, log_type="ValueError"
        )

    async def test_c021_chat_provider_error_text(self):
        from api.config import llm_chat_handler
        from services.provider_errors import ProviderHTTPError

        sentinel = _sentinel()

        class _Client:
            def complete(self, **_kwargs):
                raise ProviderHTTPError(503, sentinel, "openai", retry_after=7)

        with (
            patch("api.config.check_rate_limit", return_value=True),
            patch("api.config.require_admin_token", return_value=_ADMIN_OK),
            patch("api.config.get_admin_token", return_value="configured-token"),
            patch("api.config.LLMClient", _Client),
        ):
            outcome = await self._drive(
                llm_chat_handler,
                "POST",
                "/openclaw/llm/chat",
                json_body={"user_message": "hello"},
            )
        body = self._assert_clean(
            outcome,
            sentinel,
            status=503,
            keys={"ok", "error", "provider", "status_code", "retry_after"},
            log_type="ProviderHTTPError",
        )
        self.assertEqual(body["status_code"], 503)
        self.assertEqual(body["retry_after"], 7)


class TestModelManagerAndRecipesSentinel(_SentinelCase):
    """Rows C039, C047 (`api/model_manager.py`) and C069, C072, C076, C079 (`api/rewrite_recipes.py`)."""

    _KEYS = {"ok", "error", "detail"}

    async def test_c039_download_create(self):
        from api import model_manager as mm_api

        sentinel = _sentinel()
        with (
            patch("api.model_manager.require_admin_token", return_value=_ADMIN_OK),
            patch.object(
                mm_api.model_manager,
                "create_download_task",
                side_effect=RuntimeError(sentinel),
            ),
        ):
            outcome = await self._drive(
                mm_api.model_download_create_handler,
                "POST",
                "/openclaw/models/downloads",
                json_body={"model_id": "m1"},
            )
        body = self._assert_clean(outcome, sentinel, status=500, keys=self._KEYS)
        self.assertEqual(body["error"], "internal_error")

    async def test_c047_import(self):
        from api import model_manager as mm_api

        sentinel = _sentinel()
        with (
            patch("api.model_manager.require_admin_token", return_value=_ADMIN_OK),
            patch.object(
                mm_api.model_manager,
                "import_downloaded_model",
                side_effect=RuntimeError(sentinel),
            ),
        ):
            outcome = await self._drive(
                mm_api.model_import_handler,
                "POST",
                "/openclaw/models/import",
                json_body={"task_id": "t1"},
            )
        body = self._assert_clean(outcome, sentinel, status=500, keys=self._KEYS)
        self.assertEqual(body["error"], "internal_error")

    async def _recipe(self, handler, method, route, path, patches, json_body):
        from contextlib import ExitStack

        sentinel = _sentinel()
        with ExitStack() as stack:
            stack.enter_context(
                patch("api.rewrite_recipes.require_admin_token", return_value=_ADMIN_OK)
            )
            for factory in patches:
                stack.enter_context(factory(sentinel))
            outcome = await self._drive(
                handler, method, route, path, json_body=json_body
            )
        body = self._assert_clean(outcome, sentinel, status=500, keys=self._KEYS)
        self.assertEqual(body["error"], "internal_error")

    async def test_c069_recipe_create(self):
        from api import rewrite_recipes as rr

        await self._recipe(
            rr.rewrite_recipe_create_handler,
            "POST",
            "/openclaw/rewrite-recipes",
            None,
            [
                lambda s: patch(
                    "api.rewrite_recipes._build_recipe_from_payload",
                    side_effect=RuntimeError(s),
                )
            ],
            {"name": "n"},
        )

    async def test_c072_recipe_update(self):
        from api import rewrite_recipes as rr

        await self._recipe(
            rr.rewrite_recipe_update_handler,
            "PUT",
            "/openclaw/rewrite-recipes/{recipe_id}",
            "/openclaw/rewrite-recipes/r1",
            [
                lambda s: patch.object(
                    rr.rewrite_recipe_store, "get_recipe", return_value=object()
                ),
                lambda s: patch(
                    "api.rewrite_recipes._build_recipe_from_payload",
                    side_effect=RuntimeError(s),
                ),
            ],
            {"name": "n"},
        )

    async def test_c076_recipe_dry_run(self):
        from api import rewrite_recipes as rr

        await self._recipe(
            rr.rewrite_recipe_dry_run_handler,
            "POST",
            "/openclaw/rewrite-recipes/{recipe_id}/dry-run",
            "/openclaw/rewrite-recipes/r1/dry-run",
            [
                lambda s: patch.object(
                    rr.rewrite_recipe_store, "get_recipe", return_value=object()
                ),
                lambda s: patch(
                    "api.rewrite_recipes.dry_run_recipe", side_effect=RuntimeError(s)
                ),
            ],
            {"workflow": {}},
        )

    async def test_c079_recipe_apply(self):
        from api import rewrite_recipes as rr

        await self._recipe(
            rr.rewrite_recipe_apply_handler,
            "POST",
            "/openclaw/rewrite-recipes/{recipe_id}/apply",
            "/openclaw/rewrite-recipes/r1/apply",
            [
                lambda s: patch.object(
                    rr.rewrite_recipe_store, "get_recipe", return_value=object()
                ),
                lambda s: patch(
                    "api.rewrite_recipes.guarded_apply_recipe",
                    side_effect=RuntimeError(s),
                ),
            ],
            {"workflow": {}, "confirm": True},
        )


class TestPngInfoSentinel(_SentinelCase):
    """Row C054 (`api/pnginfo.py`): the status guard `exc.status >= 500`."""

    async def _run(self, error: BaseException):
        from api.pnginfo import pnginfo_handler

        with (
            patch("api.pnginfo.require_admin_token", return_value=_ADMIN_OK),
            patch("api.pnginfo.check_rate_limit", return_value=True),
            patch("api.pnginfo.parse_image_metadata", side_effect=error),
        ):
            return await self._drive(
                pnginfo_handler,
                "POST",
                "/openclaw/pnginfo",
                json_body={"image_b64": "x"},
            )

    async def test_c054_status_503_detail_never_carries_text(self):
        from services.pnginfo import PngInfoError

        sentinel = _sentinel()
        outcome = await self._run(
            PngInfoError("pnginfo_unavailable", sentinel, status=503)
        )
        body = self._assert_clean(
            outcome,
            sentinel,
            status=503,
            keys={"ok", "error", "detail"},
            log_type="PngInfoError",
        )
        self.assertEqual(body["error"], "pnginfo_unavailable")

    async def test_c054_status_400_body_stays_byte_identical(self):
        # Pin (G3): a designed 4xx message is returned exactly as before.
        from services.pnginfo import PngInfoError

        outcome = await self._run(
            PngInfoError("invalid_image", "Unable to decode image metadata.")
        )
        status, text, _headers = outcome
        self.assertEqual(status, 400)
        self.assertEqual(
            json.loads(text),
            {
                "ok": False,
                "error": "invalid_image",
                "detail": "Unable to decode image metadata.",
            },
        )


class TestSchedulesTriggersWebhookSentinel(_SentinelCase):
    """Rows C092, P001 (`api/schedules.py`), C102, C104 (`api/triggers.py`), C114 (`api/webhook_validate.py`)."""

    def _schedule_handlers(self, store: Any):
        from api.schedules import ScheduleHandlers

        with patch("api.schedules.get_schedule_store", return_value=store):
            return ScheduleHandlers()

    async def test_c092_run_now(self):
        from unittest.mock import MagicMock

        sentinel = _sentinel()
        store = MagicMock()
        store.get.return_value = MagicMock(template_id="t1")
        runner = MagicMock()
        runner.is_execution_delegated.return_value = False
        runner._execute_schedule.side_effect = RuntimeError(sentinel)
        handlers = self._schedule_handlers(store)
        with patch("api.schedules._get_scheduler_runner", return_value=runner):
            outcome = await self._drive(
                handlers.run_now,
                "POST",
                "/moltbot/schedules/{schedule_id}/run",
                "/moltbot/schedules/s1/run",
            )
        self._assert_clean(outcome, sentinel, status=500, keys={"error"})

    async def test_p001_delivery_contract_error_helper(self):
        from unittest.mock import MagicMock

        from services.scheduler.delivery_contract import DeliveryContractError

        sentinel = _sentinel()
        store = MagicMock()
        store.get.return_value = MagicMock(template_id="t1")
        handlers = self._schedule_handlers(store)
        with patch(
            "api.schedules.normalize_schedule_delivery",
            side_effect=DeliveryContractError("bad_delivery", sentinel),
        ):
            outcome = await self._drive(
                handlers.update_schedule,
                "PUT",
                "/moltbot/schedules/{schedule_id}",
                "/moltbot/schedules/s1",
                json_body={"delivery": {"x": 1}},
            )
        body = self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"error", "code"},
            log_type="DeliveryContractError",
        )
        self.assertEqual(body["code"], "bad_delivery")

    async def test_c102_trigger_approval_request(self):
        from unittest.mock import MagicMock

        from api.triggers import TriggerHandlers

        sentinel = _sentinel()
        service = MagicMock()
        service.create_request.side_effect = ValueError(sentinel)
        handlers = TriggerHandlers(
            require_admin_token_fn=lambda _r: _ADMIN_OK,
            template_checker=lambda _t: True,
        )
        with patch("services.approvals.get_approval_service", return_value=service):
            outcome = await self._drive(
                handlers.fire_trigger,
                "POST",
                "/moltbot/triggers/fire",
                json_body={"template_id": "t1", "require_approval": True},
            )
        self._assert_clean(
            outcome, sentinel, status=500, keys={"error"}, log_type="ValueError"
        )

    async def test_c104_trigger_execution(self):
        from api.triggers import TriggerHandlers

        sentinel = _sentinel()

        async def _submit(**_kwargs):
            raise RuntimeError(sentinel)

        handlers = TriggerHandlers(
            require_admin_token_fn=lambda _r: _ADMIN_OK,
            template_checker=lambda _t: True,
            submit_fn=_submit,
        )
        outcome = await self._drive(
            handlers.fire_trigger,
            "POST",
            "/moltbot/triggers/fire",
            json_body={"template_id": "t1", "require_approval": False},
        )
        self._assert_clean(outcome, sentinel, status=500, keys={"error"})

    async def test_c114_webhook_validate_template_render(self):
        from unittest.mock import MagicMock

        from api.webhook_validate import webhook_validate_handler

        sentinel = _sentinel()
        service = MagicMock()
        service.render_template.side_effect = RuntimeError(sentinel)
        with (
            patch("api.webhook_validate.check_rate_limit", return_value=True),
            patch("api.webhook_validate.require_auth", return_value=(True, None)),
            patch("api.webhook_validate.get_template_service", return_value=service),
        ):
            outcome = await self._drive(
                webhook_validate_handler,
                "POST",
                "/openclaw/webhook/validate",
                json_body={"version": 1, "template_id": "t1", "profile_id": "default"},
                headers={"Content-Type": "application/json"},
            )
        body = self._assert_clean(
            outcome, sentinel, status=500, keys={"ok", "error", "detail"}
        )
        self.assertEqual(body["error"], "template_error")


class TestSecretsAndDoctorSentinel(_SentinelCase):
    """Rows C095, C096 (`api/secrets.py`) and C097 (`api/security_doctor.py`)."""

    def _secret_patches(self):
        from unittest.mock import MagicMock

        return (
            patch("api.secrets.require_admin_token", return_value=_ADMIN_OK),
            patch("api.secrets.check_rate_limit", return_value=True),
            patch("api.secrets.get_admin_token", return_value="configured-token"),
            patch("api.secrets.emit_audit_event", MagicMock()),
        )

    async def test_c095_secrets_put(self):
        from api.secrets import secrets_put_handler

        sentinel = _sentinel()
        p1, p2, p3, p4 = self._secret_patches()
        with (
            p1,
            p2,
            p3,
            p4,
            patch("api.secrets.get_secret_store", side_effect=RuntimeError(sentinel)),
        ):
            outcome = await self._drive(
                secrets_put_handler,
                "PUT",
                "/openclaw/secrets",
                json_body={"provider": "openai", "api_key": "k"},
            )
        body = self._assert_clean(
            outcome, sentinel, status=500, keys={"ok", "error", "message"}
        )
        self.assertEqual(body["error"], "save_failed")

    async def test_c096_secrets_delete(self):
        from api.secrets import secrets_delete_handler

        sentinel = _sentinel()
        p1, p2, p3, p4 = self._secret_patches()
        with (
            p1,
            p2,
            p3,
            p4,
            patch("api.secrets.get_secret_store", side_effect=RuntimeError(sentinel)),
        ):
            outcome = await self._drive(
                secrets_delete_handler,
                "DELETE",
                "/openclaw/secrets/{provider}",
                "/openclaw/secrets/openai",
            )
        body = self._assert_clean(
            outcome, sentinel, status=500, keys={"ok", "error", "message"}
        )
        self.assertEqual(body["error"], "clear_failed")

    async def test_c097_security_doctor(self):
        from api.security_doctor import security_doctor_handler

        sentinel = _sentinel()
        with (
            patch("api.security_doctor.check_rate_limit", return_value=True),
            patch("api.security_doctor.require_admin_token", return_value=_ADMIN_OK),
            patch(
                "api.security_doctor.run_security_doctor",
                side_effect=RuntimeError(sentinel),
            ),
        ):
            outcome = await self._drive(
                security_doctor_handler, "GET", "/openclaw/security/doctor"
            )
        self._assert_clean(outcome, sentinel, status=500, keys=_BODY_KEYS)


class TestToolsAndAssistSentinel(_SentinelCase):
    """Rows H01 (`api/tools.py`, through `services/tool_runner.py`) and H02 (`api/assist.py` compose)."""

    async def test_h01_tool_run_exception_text(self):
        from unittest.mock import MagicMock

        from api.tools import tools_run_handler
        from services.tool_runner import ToolRunner

        sentinel = _sentinel()

        class _Tool:
            command_template: list = []
            sandbox_declared = True

            def validate_args(self, _arguments):
                raise RuntimeError(sentinel)

        runner = ToolRunner.__new__(ToolRunner)
        runner._tools = {"probe": _Tool()}
        with (
            patch("api.tools.check_surface", return_value=None),
            patch("api.tools.is_tools_enabled", return_value=True),
            patch("api.tools.require_admin_token", return_value=_ADMIN_OK),
            patch("api.tools.emit_audit_event", MagicMock()),
            patch("api.tools.get_tool_runner", return_value=runner),
            patch.object(ToolRunner, "_is_hardened_mode", return_value=False),
            patch("services.tool_runner._command_template_problem", return_value=None),
        ):
            outcome = await self._drive(
                tools_run_handler,
                "POST",
                "/openclaw/tools/{name}/run",
                "/openclaw/tools/probe/run",
                json_body={"args": {}},
            )
        body = self._assert_clean(
            outcome,
            sentinel,
            status=500,
            keys={"ok", "tool", "error", "output", "exit_code", "duration_ms"},
        )
        self.assertEqual(body["error"], "execution_error")

    async def test_h02_compose_warning_text(self):
        from api.assist import AssistHandlers

        sentinel = _sentinel()

        class _Client:
            def complete(self, *_args, **_kwargs):
                raise RuntimeError(sentinel)

        handlers = AssistHandlers()
        handlers.composer.llm_client = _Client()
        with (
            patch("api.assist.require_admin_token", return_value=_ADMIN_OK),
            patch("api.assist.check_rate_limit", return_value=True),
            patch(
                "services.automation_composer.is_template_allowed", return_value=True
            ),
            patch("services.automation_composer.TOOL_CALLING_AVAILABLE", True),
            patch.dict(os.environ, {"OPENCLAW_ENABLE_TOOL_CALLING": "1"}),
        ):
            outcome = await self._drive(
                handlers.compose_handler,
                "POST",
                "/openclaw/assist/automation/compose",
                json_body={
                    "kind": "trigger",
                    "template_id": "t1",
                    "intent": "render something",
                },
            )
        status, text, _headers = outcome
        self.assertEqual(status, 200, text)
        self.assertNotIn(sentinel, text)
        self._assert_type_logged("RuntimeError")
        body = json.loads(text)
        self.assertTrue(
            {"ok", "kind", "payload", "warnings", "used_tool_calling"} <= set(body)
        )
        # Pin: the warning keeps its stable prefix, which the existing composer test also asserts.
        self.assertTrue(any("tool_call_fallback" in w for w in body["warnings"]), text)


class TestClientErrorBodiesSentinel(_SentinelCase):
    """Rows whose 4xx body used to carry the caught exception's text (GENERIC types).

    The status and the key set stay; the text moves to the server log (the type name is logged).
    """

    # ----- approvals (C007, C010)
    def _approval_handlers(self, **service_errors: BaseException):
        from unittest.mock import MagicMock

        from api.approvals import ApprovalHandlers

        handlers = ApprovalHandlers(require_admin_token_fn=lambda _r: _ADMIN_OK)
        service = MagicMock()
        for name, error in service_errors.items():
            getattr(service, name).side_effect = error
        handlers._service = service
        return handlers

    async def test_c007_approve_value_error(self):
        sentinel = _sentinel()
        handlers = self._approval_handlers(approve=ValueError(sentinel))
        outcome = await self._drive(
            handlers.approve_request,
            "POST",
            "/openclaw/approvals/{approval_id}/approve",
            "/openclaw/approvals/a1/approve",
        )
        self._assert_clean(
            outcome, sentinel, status=400, keys={"error"}, log_type="ValueError"
        )

    async def test_c010_reject_value_error(self):
        sentinel = _sentinel()
        handlers = self._approval_handlers(reject=ValueError(sentinel))
        outcome = await self._drive(
            handlers.reject_request,
            "POST",
            "/openclaw/approvals/{approval_id}/reject",
            "/openclaw/approvals/a1/reject",
        )
        self._assert_clean(
            outcome, sentinel, status=400, keys={"error"}, log_type="ValueError"
        )

    # ----- compose (C011) and checkpoints (C014)
    async def test_c011_compose_value_error(self):
        from api.assist import AssistHandlers

        sentinel = _sentinel()
        handlers = AssistHandlers()
        with (
            patch("api.assist.require_admin_token", return_value=_ADMIN_OK),
            patch("api.assist.check_rate_limit", return_value=True),
            patch.object(
                handlers.composer,
                "compose_payload",
                side_effect=ValueError(sentinel),
            ),
        ):
            outcome = await self._drive(
                handlers.compose_handler,
                "POST",
                "/openclaw/assist/automation/compose",
                json_body={
                    "kind": "trigger",
                    "template_id": "t1",
                    "intent": "render something",
                },
            )
        self._assert_clean(
            outcome, sentinel, status=400, keys={"error"}, log_type="ValueError"
        )

    async def test_c014_create_checkpoint_value_error(self):
        from api.checkpoints_handler import create_checkpoint_handler

        sentinel = _sentinel()
        with (
            patch("api.checkpoints_handler.check_rate_limit", return_value=True),
            patch(
                "api.checkpoints_handler.require_admin_token", return_value=_ADMIN_OK
            ),
            patch(
                "api.checkpoints_handler.create_checkpoint",
                side_effect=ValueError(sentinel),
            ),
        ):
            outcome = await self._drive(
                create_checkpoint_handler,
                "POST",
                "/openclaw/checkpoints",
                json_body={"name": "n", "workflow": {"1": {"class_type": "Node"}}},
            )
        self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="ValueError",
        )

    # ----- presets (C059, C062)
    async def test_c059_create_preset_validation_text(self):
        from api.presets import PresetHandlers

        sentinel = _sentinel()
        with (
            patch("api.presets.require_admin_token", return_value=_ADMIN_OK),
            patch(
                "api.presets.Preset.validate_content",
                side_effect=ValueError(sentinel),
            ),
        ):
            outcome = await self._drive(
                PresetHandlers().create_preset,
                "POST",
                "/moltbot/presets",
                json_body={"name": "n", "content": "c"},
            )
        self._assert_clean(
            outcome, sentinel, status=400, keys={"error"}, log_type="ValueError"
        )

    async def test_c062_update_preset_validation_text(self):
        from unittest.mock import MagicMock

        from api.presets import PresetHandlers

        sentinel = _sentinel()
        preset = MagicMock()
        preset.validate_content.side_effect = ValueError(sentinel)
        with (
            patch("api.presets.require_admin_token", return_value=_ADMIN_OK),
            patch("api.presets.preset_store.get_preset", return_value=preset),
        ):
            outcome = await self._drive(
                PresetHandlers().update_preset,
                "PUT",
                "/moltbot/presets/{preset_id}",
                "/moltbot/presets/p1",
                json_body={"name": "n2"},
            )
        self._assert_clean(
            outcome, sentinel, status=400, keys={"error"}, log_type="ValueError"
        )

    # ----- rewrite recipes (C068, C071, C075, C078)
    def _recipe_patches(self):
        from unittest.mock import MagicMock

        return (
            patch("api.rewrite_recipes.require_admin_token", return_value=_ADMIN_OK),
            patch(
                "api.rewrite_recipes.rewrite_recipe_store.get_recipe",
                return_value=MagicMock(),
            ),
        )

    async def test_c068_recipe_create_validation_text(self):
        from api.rewrite_recipes import rewrite_recipe_create_handler
        from services.rewrite_recipes import RecipeValidationError

        sentinel = _sentinel()
        p1, p2 = self._recipe_patches()
        with (
            p1,
            p2,
            patch(
                "api.rewrite_recipes._build_recipe_from_payload",
                side_effect=RecipeValidationError("validation_error", sentinel),
            ),
        ):
            outcome = await self._drive(
                rewrite_recipe_create_handler,
                "POST",
                "/openclaw/rewrite/recipes",
                json_body={"name": "r"},
            )
        body = self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="RecipeValidationError",
        )
        self.assertEqual(body["error"], "validation_error")

    async def test_c071_recipe_update_validation_text(self):
        from api.rewrite_recipes import rewrite_recipe_update_handler
        from services.rewrite_recipes import RecipeValidationError

        sentinel = _sentinel()
        p1, p2 = self._recipe_patches()
        with (
            p1,
            p2,
            patch(
                "api.rewrite_recipes._build_recipe_from_payload",
                side_effect=RecipeValidationError("validation_error", sentinel),
            ),
        ):
            outcome = await self._drive(
                rewrite_recipe_update_handler,
                "PUT",
                "/openclaw/rewrite/recipes/{recipe_id}",
                "/openclaw/rewrite/recipes/r1",
                json_body={"name": "r"},
            )
        self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="RecipeValidationError",
        )

    async def test_c075_recipe_dry_run_validation_text(self):
        from api.rewrite_recipes import rewrite_recipe_dry_run_handler
        from services.rewrite_recipes import RecipeValidationError

        sentinel = _sentinel()
        p1, p2 = self._recipe_patches()
        with (
            p1,
            p2,
            patch(
                "api.rewrite_recipes.dry_run_recipe",
                side_effect=RecipeValidationError("validation_error", sentinel),
            ),
        ):
            outcome = await self._drive(
                rewrite_recipe_dry_run_handler,
                "POST",
                "/openclaw/rewrite/recipes/{recipe_id}/dry-run",
                "/openclaw/rewrite/recipes/r1/dry-run",
                json_body={"workflow": {"1": {}}},
            )
        self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="RecipeValidationError",
        )

    async def test_c078_recipe_apply_error_text(self):
        from api.rewrite_recipes import rewrite_recipe_apply_handler
        from services.rewrite_recipes import RecipeApplyError

        sentinel = _sentinel()
        workflow = {"1": {"class_type": "Node"}}
        p1, p2 = self._recipe_patches()
        with (
            p1,
            p2,
            patch(
                "api.rewrite_recipes.guarded_apply_recipe",
                side_effect=RecipeApplyError("validation_error", sentinel, workflow),
            ),
        ):
            outcome = await self._drive(
                rewrite_recipe_apply_handler,
                "POST",
                "/openclaw/rewrite/recipes/{recipe_id}/apply",
                "/openclaw/rewrite/recipes/r1/apply",
                json_body={"workflow": workflow, "confirm": True},
            )
        body = self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail", "rollback_snapshot"},
            log_type="RecipeApplyError",
        )
        # Pin: the rollback snapshot is a designed part of the body and stays.
        self.assertEqual(body["rollback_snapshot"], workflow)

    # ----- schedules (C084, C088)
    async def test_c084_create_schedule_value_error(self):
        from unittest.mock import MagicMock

        from api.schedules import ScheduleHandlers

        sentinel = _sentinel()
        with patch("api.schedules.get_schedule_store", return_value=MagicMock()):
            handlers = ScheduleHandlers(template_checker=lambda _t: True)
        with patch("api.schedules.Schedule", side_effect=ValueError(sentinel)):
            outcome = await self._drive(
                handlers.create_schedule,
                "POST",
                "/moltbot/schedules",
                json_body={"name": "n", "template_id": "t1"},
            )
        self._assert_clean(
            outcome, sentinel, status=400, keys={"error"}, log_type="ValueError"
        )

    async def test_c088_update_schedule_value_error(self):
        from unittest.mock import MagicMock

        from api.schedules import ScheduleHandlers

        sentinel = _sentinel()
        existing = MagicMock()
        existing.validate.side_effect = ValueError(sentinel)
        store = MagicMock()
        store.get.return_value = existing
        with patch("api.schedules.get_schedule_store", return_value=store):
            handlers = ScheduleHandlers(template_checker=lambda _t: True)
        outcome = await self._drive(
            handlers.update_schedule,
            "PUT",
            "/moltbot/schedules/{schedule_id}",
            "/moltbot/schedules/s1",
            json_body={"name": "n2"},
        )
        self._assert_clean(
            outcome, sentinel, status=400, keys={"error"}, log_type="ValueError"
        )

    # ----- webhook family (C105, C106-C108, C110-C113)
    _VALID_WEBHOOK_BODY = {
        "version": 1,
        "profile_id": "p1",
        "template_id": "test",
        "inputs": {},
    }

    async def test_c105_webhook_schema_text(self):
        from api.webhook import webhook_handler

        sentinel = _sentinel()
        with (
            patch("api.webhook.require_auth", return_value=(True, None)),
            patch("api.webhook.check_rate_limit", return_value=True),
            patch(
                "api.webhook.WebhookJobRequest.from_dict",
                side_effect=ValueError(sentinel),
            ),
        ):
            outcome = await self._drive(
                webhook_handler,
                "POST",
                "/openclaw/webhook",
                json_body=self._VALID_WEBHOOK_BODY,
            )
        status, text, _headers = outcome
        self.assertEqual(status, 400, text)
        self.assertNotIn(sentinel, text)
        self._assert_type_logged("ValueError")

    async def _validate_case(
        self, *, mapping=False, schema=False, render=False, raw=None
    ):
        from unittest.mock import MagicMock

        from api.webhook_validate import webhook_validate_handler

        sentinel = _sentinel()
        patches = [
            patch("api.webhook_validate.require_auth", return_value=(True, None)),
            patch("api.webhook_validate.check_rate_limit", return_value=True),
        ]
        if mapping:
            patches += [
                patch("api.webhook_validate.resolve_profile", return_value=MagicMock()),
                patch(
                    "api.webhook_validate.apply_mapping",
                    side_effect=ValueError(sentinel),
                ),
            ]
        if schema:
            patches.append(
                patch(
                    "api.webhook_validate.WebhookJobRequest.from_dict",
                    side_effect=ValueError(sentinel),
                )
            )
        if render:
            service = MagicMock()
            service.render_template.side_effect = ValueError(sentinel)
            patches.append(
                patch("api.webhook_validate.get_template_service", return_value=service)
            )
        if raw is not None:
            patches.append(patch(raw, side_effect=ValueError(sentinel)))
        from contextlib import ExitStack

        with ExitStack() as stack:
            for item in patches:
                stack.enter_context(item)
            outcome = await self._drive(
                webhook_validate_handler,
                "POST",
                "/validate",
                json_body=self._VALID_WEBHOOK_BODY,
            )
        return sentinel, outcome

    async def test_c110_webhook_validate_json_text(self):
        sentinel, outcome = await self._validate_case(
            raw="api.webhook_validate.json.loads"
        )
        body = self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="ValueError",
        )
        self.assertEqual(body["error"], "invalid_json")

    async def test_c111_webhook_validate_mapping_text(self):
        sentinel, outcome = await self._validate_case(mapping=True)
        self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="ValueError",
        )

    async def test_c112_webhook_validate_schema_text(self):
        sentinel, outcome = await self._validate_case(schema=True)
        self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="ValueError",
        )

    async def test_c113_webhook_validate_template_text(self):
        sentinel, outcome = await self._validate_case(render=True)
        body = self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="ValueError",
        )
        self.assertEqual(body["error"], "template_error")

    async def _submit_case(self, *, mapping=False, schema=False, render=False):
        from contextlib import ExitStack
        from unittest.mock import MagicMock

        from api.webhook_submit import webhook_submit_handler

        sentinel = _sentinel()
        patches = [
            patch("api.webhook_submit.require_auth", return_value=(True, None)),
            patch("api.webhook_submit.check_rate_limit", return_value=True),
        ]
        if mapping:
            patches += [
                patch("api.webhook_submit.resolve_profile", return_value=MagicMock()),
                patch(
                    "api.webhook_submit.apply_mapping",
                    side_effect=ValueError(sentinel),
                ),
            ]
        if schema:
            patches.append(
                patch(
                    "api.webhook_submit.WebhookJobRequest.from_dict",
                    side_effect=ValueError(sentinel),
                )
            )
        if render:
            service = MagicMock()
            service.render_template.side_effect = ValueError(sentinel)
            patches.append(
                patch("api.webhook_submit.get_template_service", return_value=service)
            )
        with ExitStack() as stack:
            for item in patches:
                stack.enter_context(item)
            outcome = await self._drive(
                webhook_submit_handler,
                "POST",
                "/submit",
                json_body=self._VALID_WEBHOOK_BODY,
            )
        return sentinel, outcome

    async def test_c106_webhook_submit_mapping_text(self):
        sentinel, outcome = await self._submit_case(mapping=True)
        self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="ValueError",
        )

    async def test_c107_webhook_submit_schema_text(self):
        sentinel, outcome = await self._submit_case(schema=True)
        self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="ValueError",
        )

    async def test_c108_webhook_submit_template_text(self):
        sentinel, outcome = await self._submit_case(render=True)
        body = self._assert_clean(
            outcome,
            sentinel,
            status=400,
            keys={"ok", "error", "detail"},
            log_type="ValueError",
        )
        self.assertEqual(body["error"], "template_error")


class TestSurfaceGuardSentinel(unittest.TestCase):
    """Row C116 (`services/surface_guard.py`): a guard failure in a fail-closed profile."""

    def test_c116_guard_error_reason(self):
        from services.surface_guard import check_surface

        sentinel = _sentinel()
        capture = _RecordCapture()
        root = logging.getLogger()
        root.addHandler(capture)
        try:
            with (
                patch(
                    "services.control_plane.resolve_control_plane_mode",
                    side_effect=RuntimeError(sentinel),
                ),
                patch(
                    "services.surface_guard._is_fail_closed_profile", return_value=True
                ),
            ):
                response = check_surface("webhook_execute")
        finally:
            root.removeHandler(capture)
        self.assertIsNotNone(response)
        self.assertEqual(response.status, 403)
        self.assertNotIn(sentinel, response.text)
        for value in response.headers.values():
            self.assertNotIn(sentinel, value)
        body = json.loads(response.text)
        self.assertEqual(body["code"], "SURFACE_BLOCKED")
        self.assertTrue(
            any(
                "error_type=RuntimeError" in record.getMessage()
                for record in capture.records
            ),
            [record.getMessage() for record in capture.records],
        )


# ---------------------------------------------------------------------------------------------
# Standing check (fail closed): no HTTP response carries a caught exception's text, except at an
# allowlisted DESIGNED 4xx site. The engine below is a compact data-flow pass over the shipped
# sources; its negative and positive fixtures run first so a weak engine cannot pass silently.
# ---------------------------------------------------------------------------------------------
_SCAN_DIRS = ("api", "connector", "services", "nodes", "models", "ui")
_BASE_SINKS = {"json_response", "Response", "StreamResponse", "FileResponse"}
_HTTP_EXC_STATUS = {
    "HTTPBadRequest": 400,
    "HTTPUnauthorized": 401,
    "HTTPForbidden": 403,
    "HTTPNotFound": 404,
    "HTTPMethodNotAllowed": 405,
    "HTTPConflict": 409,
    "HTTPGone": 410,
    "HTTPRequestEntityTooLarge": 413,
    "HTTPUnsupportedMediaType": 415,
    "HTTPUnprocessableEntity": 422,
    "HTTPTooManyRequests": 429,
    "HTTPInternalServerError": 500,
    "HTTPNotImplemented": 501,
    "HTTPBadGateway": 502,
    "HTTPServiceUnavailable": 503,
    "HTTPGatewayTimeout": 504,
}
_NONTEXT_ATTRS = {
    "code",
    "status",
    "status_code",
    "errno",
    "http_status",
    "retry_after",
    "provider",
    "__class__",
    "__name__",
}
_FORMAT_EXC = {
    "format_exc",
    "format_exception",
    "format_exception_only",
    "format_tb",
    "print_exc",
    "exc_info",
}
# Calls whose result never carries text (a type, a flag, a size).
_NONTEXT_CALLS = {"type", "isinstance", "issubclass", "len", "bool", "id", "hasattr"}
# Receivers whose methods only log or record; their result is not a response.
_LOG_METHODS = {
    "debug",
    "info",
    "warning",
    "warn",
    "error",
    "exception",
    "critical",
    "log",
    "inc",
    "observe",
}
_MUTATORS = {"append", "extend", "update", "add", "setdefault", "insert"}
# Statuses read from the exception type (planner ruling D5): attr name -> {type name: statuses}.
_TYPE_STATUS = {
    "PngInfoError": {400, 503},
    "ModelManagerError": {400},
}


def _callee_name(call: ast.Call) -> Optional[str]:
    f = call.func
    if isinstance(f, ast.Name):
        return f.id
    if isinstance(f, ast.Attribute):
        return f.attr
    return None


def _int_consts(node: ast.AST, consts: Dict[str, Set[int]]) -> Optional[Set[int]]:
    if isinstance(node, ast.Constant) and isinstance(node.value, int):
        return {node.value}
    if isinstance(node, ast.Name) and node.id in consts:
        return set(consts[node.id])
    if isinstance(node, ast.IfExp):
        a = _int_consts(node.body, consts)
        b = _int_consts(node.orelse, consts)
        if a is not None and b is not None:
            return a | b
    return None


def _module_consts(tree: ast.Module) -> Dict[str, Set[int]]:
    out: Dict[str, Set[int]] = {}
    for st in tree.body:
        if isinstance(st, ast.Assign):
            v = _int_consts(st.value, out)
            if v is not None:
                for t in st.targets:
                    if isinstance(t, ast.Name):
                        out.setdefault(t.id, set()).update(v)
    return out


def _func_consts(fn: ast.AST, base: Dict[str, Set[int]]) -> Dict[str, Set[int]]:
    out = {k: set(v) for k, v in base.items()}
    for n in ast.walk(fn):
        if isinstance(n, ast.Assign):
            v = _int_consts(n.value, out)
            if v is not None:
                for t in n.targets:
                    if isinstance(t, ast.Name):
                        out.setdefault(t.id, set()).update(v)
    return out


@dataclass(frozen=True)
class _Finding:
    file: str
    function: str
    expr: str
    status_class: str  # "4xx" | "5xx" | "other"
    caught: str
    line: int


class _ResponseProject:
    def __init__(self, files: Dict[str, str]) -> None:
        self.trees: Dict[str, ast.Module] = {}
        self.parse_errors: List[str] = []
        for rel, text in files.items():
            try:
                self.trees[rel] = ast.parse(text.lstrip("﻿"), filename=rel)
            except SyntaxError as exc:
                self.parse_errors.append(f"{rel}: {exc.msg} (line {exc.lineno})")
        self.consts = {rel: _module_consts(t) for rel, t in self.trees.items()}
        self.funcs: Dict[str, List[Tuple[str, ast.AST]]] = {}
        for rel, t in self.trees.items():
            for n in ast.walk(t):
                if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    self.funcs.setdefault(n.name, []).append((rel, n))
        self.sink_names = self._build_sinks()
        self._summary: Dict[str, Tuple[Set[int], Set[int]]] = {}
        self._busy: Set[str] = set()

    # ---- response wrappers (fixpoint by name): a function that returns/raises a sink call
    def _build_sinks(self) -> Set[str]:
        sinks = set(_BASE_SINKS) | set(_HTTP_EXC_STATUS)
        changed = True
        while changed:
            changed = False
            for name, defs in self.funcs.items():
                if name in sinks:
                    continue
                for _rel, fn in defs:
                    hit = False
                    for r in ast.walk(fn):
                        val = None
                        if isinstance(r, ast.Return):
                            val = r.value
                        elif isinstance(r, ast.Raise):
                            val = r.exc
                        if val is None:
                            continue
                        for c in ast.walk(val):
                            if isinstance(c, ast.Call) and _callee_name(c) in sinks:
                                hit = True
                    if hit:
                        sinks.add(name)
                        changed = True
                        break
        return sinks

    # ---- parameters of a resolved function
    @staticmethod
    def params(fn: ast.AST) -> List[str]:
        a = fn.args  # type: ignore[attr-defined]
        names = [x.arg for x in a.posonlyargs + a.args]
        if names and names[0] in ("self", "cls"):
            names = names[1:]
        return names + [x.arg for x in a.kwonlyargs]

    def forward(self, name: Optional[str]) -> Optional[str]:
        """Follow `def f(*args, **kwargs): return g(*args, **kwargs)` to g (at most 4 hops)."""
        for _ in range(4):
            defs = self.funcs.get(name or "", [])
            if len(defs) != 1:
                return name
            fn = defs[0][1]
            a = fn.args  # type: ignore[attr-defined]
            body = [b for b in fn.body if not (isinstance(b, ast.Expr) and isinstance(b.value, ast.Constant))]  # type: ignore[attr-defined]
            if (
                a.vararg is not None
                and len(body) == 1
                and isinstance(body[0], ast.Return)
                and isinstance(body[0].value, ast.Call)
                and any(isinstance(x, ast.Starred) for x in body[0].value.args)
            ):
                nxt = _callee_name(body[0].value)
                if nxt and nxt in self.funcs and nxt != name:
                    name = nxt
                    continue
            return name
        return name

    # ---- does an expression carry text of a tainted name?
    def carries(
        self, e: Optional[ast.AST], tainted: Set[str], in_handler: bool
    ) -> bool:
        if e is None:
            return False
        if isinstance(e, ast.Name):
            return e.id in tainted
        if isinstance(e, ast.Constant):
            return False
        if isinstance(e, ast.Attribute):
            if e.attr in _NONTEXT_ATTRS:
                return False
            return self.carries(e.value, tainted, in_handler)
        if isinstance(e, ast.Call):
            name = _callee_name(e)
            if name in _FORMAT_EXC and in_handler:
                return True
            if name in _NONTEXT_CALLS:
                return False
            if (
                name == "getattr"
                and len(e.args) >= 2
                and isinstance(e.args[1], ast.Constant)
                and e.args[1].value in _NONTEXT_ATTRS
            ):
                return False
            if isinstance(e.func, ast.Attribute) and name in _LOG_METHODS:
                return False
            args = list(e.args) + [k.value for k in e.keywords]
            recv = e.func.value if isinstance(e.func, ast.Attribute) else None
            if recv is not None and self.carries(recv, tainted, in_handler):
                return True
            carried = [
                i for i, a in enumerate(e.args) if self.carries(a, tainted, in_handler)
            ]
            kw_carried = [
                k.arg for k in e.keywords if self.carries(k.value, tainted, in_handler)
            ]
            if not carried and not kw_carried:
                return False
            name = self.forward(name)
            defs = self.funcs.get(name or "", [])
            if name in self.sink_names or not defs:
                return True  # a response builder's result carries; an unresolved callee fails closed
            for _rel, fn in defs:
                ps = self.params(fn)
                _flows, ret = self.summary(name or "", fn)
                for i in carried:
                    if i < len(ps) and (i in ret):
                        return True
                    if i >= len(ps):
                        return True
                for k in kw_carried:
                    if k in ps and ps.index(k) in ret:
                        return True
                    if k not in ps:
                        return True
            return False
        if isinstance(e, ast.Compare):
            return False
        if isinstance(
            e, (ast.Lambda, ast.ListComp, ast.SetComp, ast.GeneratorExp, ast.DictComp)
        ):
            return any(
                self.carries(c, tainted, in_handler)
                for c in ast.walk(e)
                if c is not e
                and isinstance(c, ast.expr)
                and not isinstance(c, ast.Lambda)
            )
        return any(
            self.carries(c, tainted, in_handler)
            for c in ast.iter_child_nodes(e)
            if isinstance(c, ast.expr)
        )

    def summary(self, name: str, fn: ast.AST) -> Tuple[Set[int], Set[int]]:
        """(params that reach a response call inside, params that reach the return value)."""
        key = f"{name}:{id(fn)}"
        if key in self._summary:
            return self._summary[key]
        if key in self._busy:
            return set(), set()
        self._busy.add(key)
        flows: Set[int] = set()
        ret: Set[int] = set()
        for i, p in enumerate(self.params(fn)):
            tainted = {p}
            self._propagate(fn.body, tainted, False)  # type: ignore[attr-defined]
            for n in ast.walk(fn):
                if (
                    isinstance(n, ast.Call)
                    and _callee_name(n) in self.sink_names
                    and self._sink_carries(n, tainted, False)
                ):
                    flows.add(i)
                if isinstance(n, ast.Return) and self.carries(n.value, tainted, False):
                    ret.add(i)
        self._busy.discard(key)
        self._summary[key] = (flows, ret)
        return flows, ret

    def _propagate(
        self, body: Iterable[ast.stmt], tainted: Set[str], in_handler: bool
    ) -> None:
        for _ in range(2):
            for st in body:
                for n in ast.walk(st):
                    if isinstance(n, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
                        v = n.value
                        if v is not None and self.carries(v, tainted, in_handler):
                            tgts = (
                                n.targets if isinstance(n, ast.Assign) else [n.target]
                            )
                            for t in tgts:
                                for x in ast.walk(t):
                                    if isinstance(x, ast.Name):
                                        tainted.add(x.id)
                    elif isinstance(n, ast.Expr) and isinstance(n.value, ast.Call):
                        c = n.value
                        if (
                            isinstance(c.func, ast.Attribute)
                            and c.func.attr in _MUTATORS
                        ):
                            if any(
                                self.carries(a, tainted, in_handler)
                                for a in list(c.args) + [k.value for k in c.keywords]
                            ):
                                for x in ast.walk(c.func.value):
                                    if isinstance(x, ast.Name):
                                        tainted.add(x.id)

    def _sink_carries(
        self, call: ast.Call, tainted: Set[str], in_handler: bool
    ) -> bool:
        name = _callee_name(call)
        args = list(call.args)
        kws = {k.arg: k.value for k in call.keywords}
        if name in _BASE_SINKS or name in _HTTP_EXC_STATUS:
            return any(self.carries(a, tainted, in_handler) for a in args) or any(
                self.carries(v, tainted, in_handler) for v in kws.values()
            )
        name = self.forward(name)
        defs = self.funcs.get(name or "", [])
        if not defs:
            return any(self.carries(a, tainted, in_handler) for a in args)
        for _rel, fn in defs:
            ps = self.params(fn)
            flows, _ret = self.summary(name or "", fn)
            for i, a in enumerate(args):
                if self.carries(a, tainted, in_handler) and (
                    i in flows or i >= len(ps)
                ):
                    return True
            for k, v in kws.items():
                if self.carries(v, tainted, in_handler) and (
                    k not in ps or ps.index(k) in flows
                ):
                    return True
        return False

    # ---- status of a sink call
    def status_of(
        self,
        call: ast.Call,
        consts: Dict[str, Set[int]],
        handler_type: str,
        guarded_below_500: Set[str],
    ) -> Set[Optional[int]]:
        name = _callee_name(call)
        if name in _HTTP_EXC_STATUS:
            return {_HTTP_EXC_STATUS[name]}
        kws = {k.arg: k.value for k in call.keywords}
        node = kws.get("status") or kws.get("status_code")
        if node is None and name not in _BASE_SINKS:
            for _rel, fn in self.funcs.get(name or "", []):
                ps = self.params(fn)
                for sp in ("status", "status_code"):
                    if sp in ps:
                        idx = ps.index(sp)
                        if idx < len(call.args):
                            node = call.args[idx]
                        else:
                            a = fn.args  # type: ignore[attr-defined]
                            allp = [x.arg for x in a.posonlyargs + a.args]
                            if allp and allp[0] in ("self", "cls"):
                                allp = allp[1:]
                            nd = len(a.defaults)
                            if sp in allp and allp.index(sp) >= len(allp) - nd:
                                node = a.defaults[allp.index(sp) - (len(allp) - nd)]
                            else:
                                for kwa, d in zip(a.kwonlyargs, a.kw_defaults):
                                    if kwa.arg == sp and d is not None:
                                        node = d
                        break
                if node is not None:
                    break
        if node is None and name not in _BASE_SINKS and name not in _HTTP_EXC_STATUS:
            # A wrapper without a status parameter answers the statuses of its own response calls.
            inner: Set[Optional[int]] = set()
            for rel, fn in self.funcs.get(name or "", []):
                fc = _func_consts(fn, self.consts.get(rel, {}))
                for c in ast.walk(fn):
                    if (
                        isinstance(c, ast.Call)
                        and c is not call
                        and _callee_name(c) in self.sink_names
                        and _callee_name(c) != name
                    ):
                        inner |= self.status_of(c, fc, handler_type, set())
            if inner:
                return inner
        if node is None:
            return {200} if name in _BASE_SINKS else {None}
        v = _int_consts(node, consts)
        if v is not None:
            return set(v)
        if isinstance(node, ast.Attribute) and node.attr in ("status", "status_code"):
            known = _TYPE_STATUS.get(handler_type)
            if known is not None:
                if ast.unparse(node.value) in guarded_below_500:
                    return {s for s in known if s < 500}
                return set(known)
        return {None}

    @staticmethod
    def class_of(statuses: Set[Optional[int]]) -> str:
        if any(s is None or s >= 500 for s in statuses):
            return "5xx"
        if statuses and all(400 <= s < 500 for s in statuses):
            return "4xx"
        return "other"

    # ---- the scan
    def scan(self) -> List[_Finding]:
        out: List[_Finding] = []
        seen: Set[Tuple[str, int, int]] = set()
        for rel, tree in sorted(self.trees.items()):
            consts_mod = self.consts[rel]
            for fn in ast.walk(tree):
                if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    continue
                consts = _func_consts(fn, consts_mod)
                for h in ast.walk(fn):
                    if not isinstance(h, ast.ExceptHandler):
                        continue
                    # the innermost enclosing function owns the handler
                    if self._owner(fn, h) is not fn:
                        continue
                    tainted: Set[str] = {h.name} if h.name else set()
                    self._propagate(h.body, tainted, True)
                    caught = ast.unparse(h.type) if h.type is not None else "bare"
                    htype = (
                        caught.split(".")[-1].strip("()")
                        if h.type is not None
                        else "bare"
                    )
                    guarded = self._guards(h.body)
                    for st in h.body:
                        for n in ast.walk(st):
                            if (
                                not isinstance(n, ast.Call)
                                or _callee_name(n) not in self.sink_names
                            ):
                                continue
                            if not self._sink_carries(n, tainted, True):
                                continue
                            key = (rel, n.lineno, n.col_offset)
                            if key in seen:
                                continue
                            seen.add(key)
                            sts = self.status_of(
                                n, consts, htype, guarded.get(id(n), set())
                            )
                            out.append(
                                _Finding(
                                    rel,
                                    fn.name,
                                    ast.unparse(n),
                                    self.class_of(sts),
                                    caught,
                                    n.lineno,
                                )
                            )
                    # A call that receives the caught exception and whose result the handler returns as its
                    # response: a violation unless the callee is resolved and does not return the text.
                    if not self._is_route_handler(fn):
                        continue  # only a route handler's return value is an HTTP response
                    for st in h.body:
                        for n in ast.walk(st):
                            if not isinstance(n, ast.Return) or n.value is None:
                                continue
                            v = (
                                n.value.value
                                if isinstance(n.value, ast.Await)
                                else n.value
                            )
                            if (
                                isinstance(v, ast.Call)
                                and _callee_name(v) not in self.sink_names
                                and self.carries(v, tainted, True)
                            ):
                                key = (rel, v.lineno, v.col_offset)
                                if key not in seen:
                                    seen.add(key)
                                    out.append(
                                        _Finding(
                                            rel,
                                            fn.name,
                                            ast.unparse(v),
                                            "5xx",
                                            caught,
                                            v.lineno,
                                        )
                                    )
        return out

    @staticmethod
    def _is_route_handler(fn: ast.AST) -> bool:
        """A function with a `request` parameter that is an aiohttp request (or is not annotated)."""
        a = fn.args  # type: ignore[attr-defined]
        for arg in a.posonlyargs + a.args + a.kwonlyargs:
            if arg.arg != "request":
                continue
            ann = ast.unparse(arg.annotation) if arg.annotation is not None else ""
            return ann in ("", "Any", "'web.Request'") or "web.Request" in ann
        return False

    @staticmethod
    def _owner(root: ast.AST, target: ast.AST) -> Optional[ast.AST]:
        owner = root
        stack = [(root, root)]
        while stack:
            node, own = stack.pop()
            if node is target:
                return own
            for c in ast.iter_child_nodes(node):
                nxt = (
                    c
                    if isinstance(
                        c, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)
                    )
                    else own
                )
                stack.append((c, nxt))
        return owner

    @staticmethod
    def _guards(body: List[ast.stmt]) -> Dict[int, Set[str]]:
        """Sink calls that follow `if X.status >= 500: ... return` in the same block see only < 500."""
        out: Dict[int, Set[str]] = {}

        def walk_block(stmts: List[ast.stmt], active: Set[str]) -> None:
            active = set(active)
            for st in stmts:
                for n in ast.walk(st):
                    if isinstance(n, ast.Call):
                        out.setdefault(id(n), set()).update(active)
                if isinstance(st, ast.If):
                    t = st.test
                    if (
                        isinstance(t, ast.Compare)
                        and len(t.ops) == 1
                        and isinstance(t.ops[0], ast.GtE)
                        and isinstance(t.left, ast.Attribute)
                        and t.left.attr in ("status", "status_code")
                        and isinstance(t.comparators[0], ast.Constant)
                        and t.comparators[0].value == 500
                        and st.body
                        and isinstance(st.body[-1], (ast.Return, ast.Raise))
                    ):
                        active.add(ast.unparse(t.left.value))
                if isinstance(st, (ast.If, ast.For, ast.While, ast.With, ast.Try)):
                    for blk in (
                        getattr(st, "body", []),
                        getattr(st, "orelse", []),
                        getattr(st, "finalbody", []),
                    ):
                        if blk:
                            walk_block(blk, active)

        walk_block(body, set())
        return out


def _read_tree(root: str) -> Dict[str, str]:
    files: Dict[str, str] = {}
    for d in _SCAN_DIRS:
        base = os.path.join(root, d)
        for dp, dn, fns in os.walk(base):
            dn[:] = [x for x in dn if x not in ("__pycache__", "node_modules")]
            for f in fns:
                if f.endswith(".py"):
                    p = os.path.join(dp, f)
                    rel = os.path.relpath(p, root).replace(os.sep, "/")
                    with open(p, "rb") as fh:
                        files[rel] = fh.read().decode("utf-8-sig")
    for f in os.listdir(root):
        if f.endswith(".py"):
            with open(os.path.join(root, f), "rb") as fh:
                files[f] = fh.read().decode("utf-8-sig")
    return files


# Each DESIGNED type's reason. A 5xx body never takes an entry, whatever the type.
_REASONS: Dict[str, str] = {
    "TenantBoundaryError": "tenant-boundary message: fixed text plus the caller's own tenant id; no server path",
    "AuthError": "authorization message: fixed text from the admin-token check; no server path",
    "ModelManagerError": "validated model-manager message, status 400 only",
    "BudgetExceededError": "execution-budget message built from constants and counts",
    "CallbackConfigError": "callback configuration message with a stable code",
    "PackError": "constants, counts and request-supplied names only; no server path, no caught-exception text",
    "ModelListValueError": "explicit raises are three fixed texts carrying only the caller's own provider name; callees reached under the except catch their own exceptions or raise only DESIGNED TenantBoundaryError; route is admin-gated",
    "PngInfoError": "guarded by exc.status < 500, planner ruling Q2",
    "RecipeApplyError": "the rollback snapshot is the caller's own submitted workflow, returned by design; the detail text is fixed",
}

# Allowlist keyed by file, function and response expression; the value is the DESIGNED type caught.
_ALLOWLIST: Dict[Tuple[str, str, str], str] = {
    (
        "api/approvals.py",
        "approve_request",
        "web.json_response({'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/approvals.py",
        "approve_request",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/approvals.py",
        "get_approval",
        "web.json_response({'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/approvals.py",
        "get_approval",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/approvals.py",
        "list_approvals",
        "web.json_response({'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/approvals.py",
        "list_approvals",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/approvals.py",
        "reject_request",
        "web.json_response({'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/approvals.py",
        "reject_request",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/bridge.py",
        "submit_handler",
        "web.json_response({'error': 'budget_exceeded', 'detail': str(e)}, status=429, headers={'Retry-After': str(getattr(e, 'retry_after', 1))})",
    ): "BudgetExceededError",
    (
        "api/config_llm_handlers.py",
        "llm_chat_response",
        "deps.web.json_response({'ok': False, 'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/config_llm_handlers.py",
        "llm_test_response",
        "deps.web.json_response({'ok': False, 'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/config_model_handlers.py",
        "llm_models_response",
        "deps.web.json_response({'ok': False, 'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/config_model_handlers.py",
        "llm_models_response",
        "deps.web.json_response({'ok': False, 'error': str(exc)}, status=400)",
    ): "ModelListValueError",
    (
        "api/config_projection_handlers.py",
        "config_get_response",
        "deps.web.json_response({'ok': False, 'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/config_projection_handlers.py",
        "config_put_response",
        "deps.web.json_response({'ok': False, 'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/connector_contracts.py",
        "connector_installation_audit_handler",
        "web.json_response({'ok': False, 'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/connector_contracts.py",
        "connector_installation_get_handler",
        "web.json_response({'ok': False, 'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/connector_contracts.py",
        "connector_installation_resolve_handler",
        "web.json_response({'ok': False, 'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/connector_contracts.py",
        "connector_installations_list_handler",
        "web.json_response({'ok': False, 'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/model_manager.py",
        "model_download_cancel_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': exc.detail}, exc.status)",
    ): "ModelManagerError",
    (
        "api/model_manager.py",
        "model_download_cancel_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/model_manager.py",
        "model_download_create_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': exc.detail}, exc.status)",
    ): "ModelManagerError",
    (
        "api/model_manager.py",
        "model_download_create_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/model_manager.py",
        "model_download_get_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': exc.detail}, exc.status)",
    ): "ModelManagerError",
    (
        "api/model_manager.py",
        "model_download_get_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/model_manager.py",
        "model_download_list_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/model_manager.py",
        "model_import_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': exc.detail}, exc.status)",
    ): "ModelManagerError",
    (
        "api/model_manager.py",
        "model_import_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/model_manager.py",
        "model_installations_list_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/model_manager.py",
        "model_search_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/packs.py",
        "import_pack_handler",
        "web.json_response({'ok': False, 'error': str(e)}, status=400)",
    ): "PackError",
    (
        "api/pnginfo.py",
        "pnginfo_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': exc.detail}, exc.status)",
    ): "PngInfoError",
    (
        "api/presets.py",
        "create_preset",
        "web.json_response({'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/presets.py",
        "delete_preset",
        "web.json_response({'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/presets.py",
        "get_preset",
        "web.json_response({'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/presets.py",
        "list_presets",
        "web.json_response({'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/presets.py",
        "update_preset",
        "web.json_response({'error': exc.code, 'message': str(exc)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/rewrite_recipes.py",
        "rewrite_recipe_apply_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/rewrite_recipes.py",
        "rewrite_recipe_apply_handler",
        "_recipe_error_response(exc, 'rewrite recipe apply', extra={'rollback_snapshot': exc.rollback_snapshot})",
    ): "RecipeApplyError",
    (
        "api/rewrite_recipes.py",
        "rewrite_recipe_create_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/rewrite_recipes.py",
        "rewrite_recipe_delete_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/rewrite_recipes.py",
        "rewrite_recipe_dry_run_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/rewrite_recipes.py",
        "rewrite_recipe_get_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/rewrite_recipes.py",
        "rewrite_recipe_update_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/rewrite_recipes.py",
        "rewrite_recipes_list_handler",
        "_json({'ok': False, 'error': exc.code, 'detail': str(exc)}, 403)",
    ): "TenantBoundaryError",
    (
        "api/schedules.py",
        "create_schedule",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/schedules.py",
        "delete_schedule",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/schedules.py",
        "get_schedule",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/schedules.py",
        "list_all_runs",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/schedules.py",
        "list_runs",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/schedules.py",
        "list_schedules",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/schedules.py",
        "run_now",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/schedules.py",
        "toggle_schedule",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/schedules.py",
        "update_schedule",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/templates.py",
        "templates_list_handler",
        "web.json_response({'ok': False, 'error': e.code, 'message': str(e)}, status=403)",
    ): "TenantBoundaryError",
    (
        "api/triggers.py",
        "_execute_trigger",
        "web.json_response({'error': 'budget_exceeded', 'detail': str(e)}, status=429, headers={'Retry-After': str(getattr(e, 'retry_after', 1))})",
    ): "BudgetExceededError",
    (
        "api/triggers.py",
        "fire_trigger",
        "web.json_response({'error': str(e), 'code': e.code}, status=400)",
    ): "CallbackConfigError",
    (
        "api/triggers.py",
        "fire_trigger",
        "web.json_response({'error': str(e)}, status=403)",
    ): "AuthError",
    (
        "api/webhook_submit.py",
        "webhook_submit_handler",
        "web.json_response({'ok': False, 'error': 'budget_exceeded', 'detail': str(e)}, status=status, headers={'Retry-After': str(getattr(e, 'retry_after', 1))})",
    ): "BudgetExceededError",
    (
        "api/webhook_validate.py",
        "webhook_validate_handler",
        "web.json_response({'ok': False, 'error': 'payload_too_large', 'detail': str(e)}, status=413, headers={'Retry-After': str(e.retry_after)})",
    ): "BudgetExceededError",
}


def _evaluate(
    findings: Iterable[_Finding],
    allowlist: Dict[Tuple[str, str, str], str],
    *,
    enforce_status_class: bool = True,
) -> List[str]:
    """Problems of a scan: an unlisted site, a 5xx body, a wrong type, a stale entry."""
    problems: List[str] = []
    used: Dict[Tuple[str, str, str], int] = {}
    for item in findings:
        where = f"{item.file}:{item.line} {item.function}: {item.expr[:90]}"
        if enforce_status_class and item.status_class != "4xx":
            problems.append(f"{item.status_class} body carries exception text: {where}")
            continue
        key = (item.file, item.function, item.expr)
        if key not in allowlist:
            problems.append(f"unlisted site: {where}")
            continue
        used[key] = used.get(key, 0) + 1
        declared = allowlist[key]
        caught = {
            "deps.tenant_boundary_error": "TenantBoundaryError",
            "callback_delivery.CallbackConfigError": "CallbackConfigError",
            "(TypeError, ValueError)": "ModelListValueError",
        }.get(item.caught, item.caught)
        if caught != declared:
            problems.append(
                f"entry declares {declared} but the site catches {caught}: {where}"
            )
    for key, declared in allowlist.items():
        if used.get(key, 0) < 1:
            problems.append(f"stale allowlist entry (no matching site): {key}")
    return problems


def _scan_source(source: str, name: str = "fixture.py") -> List[_Finding]:
    project = _ResponseProject({name: textwrap.dedent(source)})
    assert not project.parse_errors, project.parse_errors
    return project.scan()


# Top-level names that never ship response code (tooling, tests, docs, data and caches).
_NOT_SHIPPED_DIRS = {
    "reference",
    "REFERENCE",
    "node_modules",
    "__pycache__",
    "tests",
    "scripts",
    "docs",
    "web",
    "assets",
    "data",
    "openclaw_state",
    "registry",
}
_RESPONSE_CALL = re.compile(
    r"\b(json_response|StreamResponse|FileResponse|web\.Response)\b"
)


def _response_dirs(root: str) -> Set[str]:
    """Top-level directories under `root` whose Python files build HTTP responses.

    GUARD: this walk also sees untracked local directories that differ per checkout (virtual
    environments such as `.venv-wsl`, tool caches, scratch worktrees). A hard-coded list of such
    names let the check fail on the gate host and pass in a worktree that lacked the directory.
    Skip them by shape: any name that starts with a dot, and any directory (at any level) that
    holds a `pyvenv.cfg`. Do not narrow this back to a name list.
    """

    def skipped(parent: str, name: str) -> bool:
        return (
            name.startswith(".")
            or name in _NOT_SHIPPED_DIRS
            or os.path.isfile(os.path.join(parent, name, "pyvenv.cfg"))
        )

    found: Set[str] = set()
    for entry in os.listdir(root):
        if skipped(root, entry) or not os.path.isdir(os.path.join(root, entry)):
            continue
        for dirpath, dirnames, filenames in os.walk(os.path.join(root, entry)):
            dirnames[:] = [d for d in dirnames if not skipped(dirpath, d)]
            for name in filenames:
                if not name.endswith(".py"):
                    continue
                with open(os.path.join(dirpath, name), "rb") as handle:
                    if _RESPONSE_CALL.search(
                        handle.read().decode("utf-8-sig", "replace")
                    ):
                        found.add(entry)
    return found


class TestStandingResponseCheck(unittest.TestCase):
    """AC03: the whole shipped set, fail closed."""

    _ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    _scan_cache: Optional[Tuple[List[_Finding], List[str]]] = None

    @classmethod
    def _scan_repo(cls) -> Tuple[List[_Finding], List[str]]:
        if cls._scan_cache is None:
            project = _ResponseProject(_read_tree(cls._ROOT))
            cls._scan_cache = (project.scan(), project.parse_errors)
        return cls._scan_cache

    # ----- the repository
    def test_every_shipped_file_parses(self):
        _findings, parse_errors = self._scan_repo()
        self.assertEqual(parse_errors, [])

    def test_no_response_carries_exception_text_outside_the_allowlist(self):
        findings, _errors = self._scan_repo()
        self.assertEqual(_evaluate(findings, _ALLOWLIST), [])

    def test_every_allowlist_entry_has_a_written_reason(self):
        for key, declared in _ALLOWLIST.items():
            self.assertIn(declared, _REASONS, key)
            self.assertTrue(_REASONS[declared].strip(), key)

    def test_scanned_directories_cover_every_directory_with_response_calls(self):
        self.assertLessEqual(
            _response_dirs(self._ROOT),
            set(_SCAN_DIRS),
            "a directory builds responses but is not scanned",
        )

    def test_fixture_response_dirs_ignore_local_environments_only(self):
        """Virtual environments are skipped by shape; a new package with response calls is reported."""
        call = 'async def h(request):\n    return web.json_response({"ok": True})\n'
        root = tempfile.mkdtemp(prefix="openclaw_s_dirs_")
        self.addCleanup(shutil.rmtree, root, ignore_errors=True)

        def put(*parts: str, text: str = call) -> None:
            path = os.path.join(root, *parts)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as handle:
                handle.write(text)

        put(".venv-x", "pyvenv.cfg", text="home = /x\n")
        put(".venv-x", "lib", "module.py")
        put("venvlike", "pyvenv.cfg", text="home = /x\n")
        put("venvlike", "module.py")
        put("newpkg", "module.py")
        put("outer", "inner_env", "pyvenv.cfg", text="home = /x\n")
        put("outer", "inner_env", "module.py")
        put("outer", "plain.py", text="VALUE = 1\n")
        self.assertEqual(_response_dirs(root), {"newpkg"})
        put("outer", "handler.py")
        self.assertEqual(_response_dirs(root), {"newpkg", "outer"})

    # ----- negative fixtures: the check must fail on each of these
    def _assert_flagged(self, source: str, status_class: Optional[str] = None):
        findings = _scan_source(source)
        self.assertTrue(findings, source)
        self.assertTrue(_evaluate(findings, {}), source)
        if status_class is not None:
            self.assertEqual({item.status_class for item in findings}, {status_class})

    def test_fixture_except_exception_str(self):
        self._assert_flagged(
            """
            async def h(request):
                try:
                    work()
                except Exception as e:
                    return web.json_response({"error": str(e)}, status=400)
            """,
            "4xx",
        )

    def test_fixture_bare_except_format_exc(self):
        self._assert_flagged(
            """
            async def h(request):
                try:
                    work()
                except:
                    return web.json_response({"trace": traceback.format_exc()}, status=400)
            """
        )

    def test_fixture_builtin_type(self):
        self._assert_flagged(
            """
            async def h(request):
                try:
                    work()
                except ValueError as e:
                    return web.json_response({"error": f"bad input: {e}"}, status=400)
            """
        )

    def test_fixture_project_type_catch_is_not_exempt(self):
        self._assert_flagged(
            """
            class DesignedError(Exception):
                pass

            async def h(request):
                try:
                    work()
                except DesignedError as e:
                    return web.json_response({"error": str(e)}, status=400)
            """
        )

    def test_fixture_data_flow_forms(self):
        forms = {
            "assigned variable": 'msg = str(e)\n    return web.json_response({"m": msg}, status=400)',
            "f-string": 'return web.json_response({"m": f"x {e}"}, status=400)',
            "args": 'return web.json_response({"m": e.args[0]}, status=400)',
            "repr": 'return web.json_response({"m": repr(e)}, status=400)',
            "detail attribute": 'return web.json_response({"m": e.detail}, status=400)',
            "message attribute": 'return web.json_response({"m": e.message}, status=400)',
            "cause": 'return web.json_response({"m": str(e.__cause__)}, status=400)',
            "percent format": 'return web.json_response({"m": "x %s" % e}, status=400)',
            "str.format": 'return web.json_response({"m": "x {}".format(e)}, status=400)',
            "list append": 'parts = []\n    parts.append(str(e))\n    return web.json_response({"m": parts}, status=400)',
            "http exception": "raise web.HTTPBadRequest(text=str(e))",
        }
        for label, tail in forms.items():
            source = (
                "async def h(request):\n  try:\n    work()\n  except ValueError as e:\n    "
                + tail
                + "\n"
            )
            with self.subTest(form=label):
                self._assert_flagged(source)

    def test_fixture_non_text_uses_are_not_findings(self):
        findings = _scan_source(
            """
            async def h(request):
                try:
                    work()
                except ValueError as e:
                    logger.warning("failed %s", e)
                    return web.json_response(
                        {"error": "bad_request", "code": e.code, "type": type(e).__name__}, status=400
                    )
            """
        )
        self.assertEqual(findings, [])

    # ----- callee form: three negative fixtures and one positive
    def test_fixture_callee_helper_returns_the_text_into_a_response(self):
        self._assert_flagged(
            """
            def _helper(err):
                return web.json_response({"error": str(err)}, status=400)

            async def h(request):
                try:
                    work()
                except ValueError as e:
                    return _helper(e)
            """
        )

    def test_fixture_callee_helper_that_ignores_the_parameter_passes(self):
        findings = _scan_source(
            """
            def _helper(err):
                return web.json_response({"error": "bad_request"}, status=400)

            async def h(request):
                try:
                    work()
                except ValueError as e:
                    return _helper(e)
            """
        )
        self.assertEqual(findings, [])

    def test_fixture_callee_unresolvable_result_returned_as_the_response(self):
        self._assert_flagged(
            """
            async def h(request):
                try:
                    work()
                except ValueError as e:
                    return await unknown_package.build_reply(e)
            """
        )

    def test_fixture_callee_logging_through_an_unresolvable_logger_passes(self):
        findings = _scan_source(
            """
            async def h(request):
                try:
                    work()
                except ValueError as e:
                    self._unknown_audit.record(e)
                    return web.json_response({"error": "bad_request"}, status=400)
            """
        )
        self.assertEqual(findings, [])

    # ----- status class
    def test_fixture_status_500_is_5xx_and_unresolved_status_fails_closed(self):
        flagged = _scan_source(
            """
            async def h(request):
                try:
                    work()
                except ValueError as e:
                    return web.json_response({"error": str(e)}, status=500)
            """
        )
        self.assertEqual({item.status_class for item in flagged}, {"5xx"})
        unresolved = _scan_source(
            """
            async def h(request, status):
                try:
                    work()
                except ValueError as e:
                    return web.json_response({"error": str(e)}, status=status)
            """
        )
        self.assertEqual({item.status_class for item in unresolved}, {"5xx"})

    def test_fixture_allowlist_never_covers_a_5xx_body(self):
        """RED/GREEN fixture for the 5xx rule: a DESIGNED message in a 500 body at a listed site."""
        source = """
            class DesignedError(Exception):
                pass

            async def h(request):
                try:
                    work()
                except DesignedError as e:
                    return web.json_response({"error": str(e)}, status=500)
            """
        findings = _scan_source(source)
        item = findings[0]
        allowlist = {(item.file, item.function, item.expr): "DesignedError"}
        self.assertTrue(
            _evaluate(findings, allowlist), "a listed 5xx body must still fail"
        )

    def test_fixture_mixed_status_is_allowed_only_behind_the_guard(self):
        template = """
            def _json(data, status=200):
                return web.json_response(data, status=status)

            async def h(request):
                try:
                    work()
                except PngInfoError as exc:
                    {guard}
                    return _json({{"detail": exc.detail}}, exc.status)
            """
        guarded = _scan_source(
            template.format(
                guard='if exc.status >= 500:\n                        return _json({"detail": "x"}, exc.status)'
            )
        )
        self.assertEqual({item.status_class for item in guarded}, {"4xx"})
        unguarded = _scan_source(template.format(guard="pass"))
        self.assertEqual({item.status_class for item in unguarded}, {"5xx"})

    def test_fixture_stale_and_mistyped_entries_fail(self):
        findings = _scan_source(
            """
            async def h(request):
                try:
                    work()
                except AuthError as e:
                    return web.json_response({"error": str(e)}, status=403)
            """
        )
        item = findings[0]
        key = (item.file, item.function, item.expr)
        self.assertEqual(_evaluate(findings, {key: "AuthError"}), [])
        self.assertTrue(_evaluate(findings, {key: "PackError"}))
        self.assertTrue(
            _evaluate(findings, {key: "AuthError", ("x.py", "g", "y"): "AuthError"})
        )

    # ----- files
    def test_fixture_unparsable_file_fails_closed(self):
        project = _ResponseProject({"broken.py": "def (:\n"})
        self.assertTrue(project.parse_errors)

    def test_fixture_bom_at_the_start_of_a_file_is_read(self):
        project = _ResponseProject(
            {
                "bom.py": "\ufeffasync def h(request):\n  try:\n    work()\n  except ValueError as e:\n"
                '    return web.json_response({"m": str(e)}, status=400)\n'
            }
        )
        self.assertEqual(project.parse_errors, [])
        self.assertEqual(len(project.scan()), 1)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
