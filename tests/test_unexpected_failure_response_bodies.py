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

import json
import logging
import os
import re
import shutil
import tempfile
import unittest
import uuid
from typing import Any, Dict, Iterable, Optional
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

    async def test_c028_unexpected_error_without_cache(self):
        sentinel = _sentinel()
        outcome = await self._models(OSError(sentinel), None)
        self._assert_clean(
            outcome, sentinel, status=500, keys=_BODY_KEYS, log_type="OSError"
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


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
