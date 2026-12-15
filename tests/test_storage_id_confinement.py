"""Stored-item ids must stay plain file names in the preset, rewrite-recipe and
parameter-lab stores.

The id of a stored item is a route parameter, and each store turned it into a file
name without checking it. An id such as ``../victim`` then made the store read,
rewrite or delete a ``.json`` file outside its own directory. These tests keep the
target files in the test's own temporary directory and assert that every store
treats a hostile id as "not found" and leaves the outside file untouched.
"""

import json
import os
import subprocess
import tempfile
import unicodedata
import unittest
from pathlib import Path
from unittest.mock import patch

from services.parameter_lab import ExperimentStore
from services.paths import (
    STORAGE_ID_MAX_LENGTH,
    InvalidStorageIdError,
    storage_file_path,
)
from services.presets.models import Preset
from services.presets.storage import PresetStore
from services.rewrite_recipes import (
    RecipeValidationError,
    RewriteRecipe,
    RewriteRecipeStore,
)

try:
    from aiohttp import web
    from aiohttp.test_utils import AioHTTPTestCase, unittest_run_loop
    from yarl import URL
except Exception:  # pragma: no cover
    web = None  # type: ignore
    AioHTTPTestCase = unittest.TestCase  # type: ignore
    URL = None  # type: ignore

    def unittest_run_loop(fn):  # type: ignore
        return fn


VICTIM_NAME = "victim"


def hostile_ids(victim_stem: str) -> list[str]:
    """Ids that would reach ``<victim_stem>.json`` if used as a raw file name."""
    ids = [
        f"../{VICTIM_NAME}",
        f"..\\{VICTIM_NAME}",
        f"../../{VICTIM_NAME}",
        f"sub/../../{VICTIM_NAME}",
        victim_stem,  # absolute path of the victim, without the suffix
        victim_stem.replace("\\", "/"),
        f"{VICTIM_NAME}.json::$DATA",
        f"C:{VICTIM_NAME}",
        "..",
        ".",
        "",
        "a/b",
        "a\\b",
        "bad\x00id",
        "x" * (STORAGE_ID_MAX_LENGTH + 1),
        "NUL",
        "con.backup",
        "COM1.json",
        f"\\\\host\\share\\{VICTIM_NAME}",  # UNC
        f"\\\\?\\C:\\{VICTIM_NAME}",  # extended-length prefix
        f"{VICTIM_NAME} ",  # trailing space
        f"{VICTIM_NAME}:stream",
        # Look-alikes: NFKC folds these to "../victim", so a normalising layer
        # between the route and the store must not turn them into a traversal.
        unicodedata.normalize("NFKD", "\uff0e\uff0e\uff0f") + VICTIM_NAME,
        "\uff0e\uff0e\uff0f" + VICTIM_NAME,
        "\u2025/" + VICTIM_NAME,
        "caf\u00e9",
    ]
    return ids


REPOSITORY_ROOT = Path(__file__).resolve().parents[1]


def assert_outside_repository(path: Path) -> None:
    """Fail loudly when TMP/TEMP points into the checkout.

    GUARD: the link tests below create a link and remove it again. A link inside the
    repository (or any worktree) could be followed by a later recursive delete, so a
    temp root under the repository is refused instead of skipped.
    """
    real = Path(os.path.realpath(path))
    if real == REPOSITORY_ROOT or REPOSITORY_ROOT in real.parents:
        raise AssertionError("test temp root is inside the repository: " + str(real))


def make_directory_link(link: Path, target: Path) -> None:
    """Create a directory link (junction on Windows, symlink elsewhere).

    Both paths must lie in the same temporary directory; the target is a directory
    created by the test itself.
    """
    assert link.parent == target.parent or target.parent in link.parents
    if os.name == "nt":
        result = subprocess.run(  # noqa: S603 - fixed argv, paths made by the test
            ["cmd", "/c", "mklink", "/J", str(link), str(target)],
            capture_output=True,
            text=True,
            check=False,
        )
        assert result.returncode == 0, result.stdout + result.stderr
    else:
        os.symlink(target, link, target_is_directory=True)


def remove_directory_link(link: Path) -> None:
    """Remove only the link, then assert that it is gone, before any tree removal."""
    if os.name == "nt":
        os.rmdir(link)  # on a junction this removes the junction, not its target
    else:
        os.unlink(link)
    assert not os.path.lexists(link), "link still present after removal"


class StorageIdWorkspace:
    """A temp dir holding one store directory and a sibling victim file."""

    def __init__(self, store_subdir: str):
        self._tmp = tempfile.TemporaryDirectory(prefix="openclaw_storage_id_")
        self.root = Path(self._tmp.name)
        assert_outside_repository(self.root)
        self.store_dir = self.root / store_subdir
        self.store_dir.mkdir()
        self.victim = self.root / f"{VICTIM_NAME}.json"
        self.victim_stem = str(self.root / VICTIM_NAME)

    def write_victim(self, document: dict) -> bytes:
        data = json.dumps(document, indent=2).encode("utf-8")
        self.victim.write_bytes(data)
        return data

    def outside_entries(self) -> set[str]:
        return {entry.name for entry in self.root.iterdir()}

    def cleanup(self) -> None:
        self._tmp.cleanup()


class TestStorageFilePathHelper(unittest.TestCase):
    def setUp(self):
        self.work = StorageIdWorkspace("store")
        self.addCleanup(self.work.cleanup)

    def test_hostile_ids_are_refused(self):
        for item_id in hostile_ids(self.work.victim_stem):
            with self.subTest(item_id=item_id):
                with self.assertRaises(InvalidStorageIdError):
                    storage_file_path(self.work.store_dir, item_id)

    def test_non_string_ids_are_refused(self):
        for item_id in (None, 7, b"abc", ["abc"]):
            with self.subTest(item_id=item_id):
                with self.assertRaises(InvalidStorageIdError):
                    storage_file_path(self.work.store_dir, item_id)

    def test_plain_ids_resolve_inside_the_store(self):
        store_real = os.path.realpath(self.work.store_dir)
        for item_id in (
            "2f6c1c0e-3d0a-4f7e-9d63-0c9f0f6c4c11",
            "exp_1a2b3c4d",
            "cmp_00ff00ff",
            "a.b-c_d",
            "x" * STORAGE_ID_MAX_LENGTH,
        ):
            with self.subTest(item_id=item_id):
                path = storage_file_path(self.work.store_dir, item_id)
                self.assertEqual(os.path.dirname(str(path)), store_real)
                self.assertEqual(path.name, f"{item_id}.json")


class TestStoresRefuseHostileIds(unittest.TestCase):
    """The same hostile ids must be refused by every store, on every platform."""

    def _victim_document_for_preset(self) -> dict:
        return Preset.new("outside", {"text": "outside"}, category="prompt").to_dict()

    def test_preset_store(self):
        work = StorageIdWorkspace("presets")
        self.addCleanup(work.cleanup)
        store = PresetStore(storage_dir=work.store_dir)
        before = work.write_victim(self._victim_document_for_preset())
        entries = work.outside_entries()

        for item_id in hostile_ids(work.victim_stem):
            with self.subTest(item_id=item_id):
                self.assertIsNone(store.get_preset(item_id))
                self.assertFalse(store.delete_preset(item_id))
                forged = Preset.new("forged", {"text": "x"}, category="prompt")
                forged.id = item_id
                self.assertFalse(store.save_preset(forged))
                self.assertEqual(work.victim.read_bytes(), before)
                self.assertEqual(work.outside_entries(), entries)
                self.assertEqual(list(work.store_dir.iterdir()), [])

    def test_preset_store_still_round_trips_a_real_id(self):
        work = StorageIdWorkspace("presets")
        self.addCleanup(work.cleanup)
        store = PresetStore(storage_dir=work.store_dir)
        preset = Preset.new("kept", {"text": "kept"}, category="prompt")
        self.assertTrue(store.save_preset(preset))
        self.assertIsNotNone(store.get_preset(preset.id))
        self.assertTrue(store.delete_preset(preset.id))

    def test_rewrite_recipe_store(self):
        work = StorageIdWorkspace("recipes")
        self.addCleanup(work.cleanup)
        store = RewriteRecipeStore(storage_dir=work.store_dir)
        outside = RewriteRecipe.new(
            name="outside",
            prompt_template="outside",
            operations=[{"path": "/1/inputs/text", "value": "x"}],
        )
        before = work.write_victim(outside.to_dict())
        entries = work.outside_entries()

        for item_id in hostile_ids(work.victim_stem):
            with self.subTest(item_id=item_id):
                self.assertIsNone(store.get_recipe(item_id))
                self.assertFalse(store.delete_recipe(item_id))
                forged = RewriteRecipe.new(
                    name="forged",
                    prompt_template="x",
                    operations=[{"path": "/1/inputs/text", "value": "x"}],
                )
                forged.id = item_id
                with self.assertRaises(RecipeValidationError):
                    store.save_recipe(forged)
                self.assertEqual(work.victim.read_bytes(), before)
                self.assertEqual(work.outside_entries(), entries)
                self.assertEqual(list(work.store_dir.iterdir()), [])

    def test_rewrite_recipe_store_still_round_trips_a_real_id(self):
        work = StorageIdWorkspace("recipes")
        self.addCleanup(work.cleanup)
        store = RewriteRecipeStore(storage_dir=work.store_dir)
        recipe = RewriteRecipe.new(
            name="kept",
            prompt_template="kept",
            operations=[{"path": "/1/inputs/text", "value": "x"}],
        )
        self.assertTrue(store.save_recipe(recipe))
        self.assertIsNotNone(store.get_recipe(recipe.id))
        self.assertTrue(store.delete_recipe(recipe.id))

    def test_parameter_lab_experiment_store(self):
        work = StorageIdWorkspace("experiments")
        self.addCleanup(work.cleanup)
        # ExperimentStore keeps its files in <state_dir>/experiments.
        store = ExperimentStore(work.root)
        self.assertEqual(Path(store.store_dir), work.store_dir)
        before = work.write_victim({"experiment_id": "outside", "secret": "outside"})
        entries = work.outside_entries()

        for item_id in hostile_ids(work.victim_stem):
            with self.subTest(item_id=item_id):
                self.assertIsNone(store.get_plan(item_id))
                self.assertFalse(
                    store.update_experiment(
                        item_id, "run_1", output={"x": 1}, status="completed"
                    )
                )
                self.assertEqual(work.victim.read_bytes(), before)
                self.assertEqual(work.outside_entries(), entries)
                self.assertEqual(list(work.store_dir.iterdir()), [])

    def test_parameter_lab_store_still_updates_a_real_id(self):
        work = StorageIdWorkspace("experiments")
        self.addCleanup(work.cleanup)
        store = ExperimentStore(work.root)
        document = {"experiment_id": "exp_1a2b3c4d", "runs": []}
        (work.store_dir / "exp_1a2b3c4d.json").write_text(
            json.dumps(document), encoding="utf-8"
        )
        self.assertTrue(store.update_experiment("exp_1a2b3c4d", "run_1", status="ok"))
        loaded = store.get_plan("exp_1a2b3c4d")
        self.assertEqual(loaded["results"]["run_1"]["status"], "ok")


class TestStoresRefuseLinkedEntries(unittest.TestCase):
    """A directory link named ``<id>.json`` inside a store points outside it.

    Windows uses a junction (no privilege needed), other platforms a symlink. The link
    target is a directory made inside the same temporary directory; the link is removed
    first and asserted gone, and only then is the temporary tree removed.
    """

    def _prepare(self, subdir: str):
        work = StorageIdWorkspace(subdir)
        outside_dir = work.root / "outside_dir"
        outside_dir.mkdir()
        marker = outside_dir / "marker.txt"
        marker.write_text("keep", encoding="utf-8")
        link = work.store_dir / "evil.json"
        make_directory_link(link, outside_dir)

        def cleanup():
            # Order is pinned by test_cleanup_order_removes_the_link_first.
            if os.path.lexists(link):
                remove_directory_link(link)
            work.cleanup()

        self.addCleanup(cleanup)
        return work, link, marker

    def _assert_intact(self, link: Path, marker: Path) -> None:
        self.assertTrue(os.path.lexists(link))
        self.assertEqual(marker.read_text(encoding="utf-8"), "keep")

    def test_preset_store(self):
        work, link, marker = self._prepare("presets")
        store = PresetStore(storage_dir=work.store_dir)
        self.assertIsNone(store.get_preset("evil"))
        self.assertFalse(store.delete_preset("evil"))
        forged = Preset.new("forged", {"text": "x"}, category="prompt")
        forged.id = "evil"
        self.assertFalse(store.save_preset(forged))
        self._assert_intact(link, marker)
        self.assertEqual([p.name for p in work.root.iterdir() if p.is_file()], [])

    def test_rewrite_recipe_store(self):
        work, link, marker = self._prepare("recipes")
        store = RewriteRecipeStore(storage_dir=work.store_dir)
        self.assertIsNone(store.get_recipe("evil"))
        self.assertFalse(store.delete_recipe("evil"))
        forged = RewriteRecipe.new(
            name="forged",
            prompt_template="x",
            operations=[{"path": "/1/inputs/text", "value": "x"}],
        )
        forged.id = "evil"
        with self.assertRaises(RecipeValidationError):
            store.save_recipe(forged)
        self._assert_intact(link, marker)

    def test_parameter_lab_experiment_store(self):
        work, link, marker = self._prepare("experiments")
        store = ExperimentStore(work.root)
        self.assertIsNone(store.get_plan("evil"))
        self.assertFalse(store.update_experiment("evil", "run_1", status="ok"))
        self._assert_intact(link, marker)

    def test_cleanup_order_removes_the_link_first(self):
        work = StorageIdWorkspace("store")
        target = work.root / "target_dir"
        target.mkdir()
        (target / "keep.txt").write_text("keep", encoding="utf-8")
        link = work.store_dir / "link_dir"
        make_directory_link(link, target)
        self.assertTrue(os.path.lexists(link))
        remove_directory_link(link)
        self.assertFalse(os.path.lexists(link))
        # The target survived the link-only removal.
        self.assertTrue((target / "keep.txt").exists())
        work.cleanup()

    def test_temp_root_is_outside_the_repository(self):
        work = StorageIdWorkspace("store")
        self.addCleanup(work.cleanup)
        with self.assertRaises(AssertionError):
            assert_outside_repository(REPOSITORY_ROOT / "tests")
        assert_outside_repository(work.root)


@unittest.skipIf(web is None, "aiohttp not installed")
class TestHandlersRefuseEncodedSeparatorIds(AioHTTPTestCase):
    """The route decodes ``%2F`` inside one segment, so a raw ``../`` id reaches the
    store on every platform, not only on Windows."""

    ENCODED = "..%2F" + VICTIM_NAME

    async def get_application(self):
        from api.presets import PresetHandlers
        from api.rewrite_recipes import (
            rewrite_recipe_delete_handler,
            rewrite_recipe_get_handler,
            rewrite_recipe_update_handler,
        )
        from services import parameter_lab as lab

        presets = PresetHandlers()
        app = web.Application()
        app.router.add_get("/openclaw/presets/{preset_id}", presets.get_preset)
        app.router.add_put("/openclaw/presets/{preset_id}", presets.update_preset)
        app.router.add_delete("/openclaw/presets/{preset_id}", presets.delete_preset)
        app.router.add_get(
            "/openclaw/rewrite/recipes/{recipe_id}", rewrite_recipe_get_handler
        )
        app.router.add_put(
            "/openclaw/rewrite/recipes/{recipe_id}", rewrite_recipe_update_handler
        )
        app.router.add_delete(
            "/openclaw/rewrite/recipes/{recipe_id}", rewrite_recipe_delete_handler
        )
        app.router.add_get(
            "/openclaw/lab/experiments/{exp_id}", lab.get_experiment_handler
        )
        app.router.add_post(
            "/openclaw/lab/experiments/{exp_id}/runs/{run_id}",
            lab.update_experiment_handler,
        )
        return app

    def setUp(self):
        super().setUp()
        self.work = StorageIdWorkspace("store")
        self.addCleanup(self.work.cleanup)

    def _url(self, template: str) -> "URL":
        # encoded=True keeps %2F as sent; the server side decodes it into the id.
        return URL(template.format(id=self.ENCODED), encoded=True)

    async def _assert_untouched(self, before: bytes, store_dir: Path = None) -> None:
        self.assertEqual(self.work.victim.read_bytes(), before)
        self.assertEqual(list((store_dir or self.work.store_dir).iterdir()), [])

    @patch("api.presets.require_admin_token", return_value=(True, None))
    @unittest_run_loop
    async def test_preset_routes(self, _admin):
        store = PresetStore(storage_dir=self.work.store_dir)
        before = self.work.write_victim(
            Preset.new("outside", {"text": "outside"}, category="prompt").to_dict()
        )
        with patch("api.presets.preset_store", store):
            for method in ("get", "delete"):
                resp = await getattr(self.client, method)(
                    self._url("/openclaw/presets/{id}")
                )
                self.assertEqual(resp.status, 404, method)
                await self._assert_untouched(before)
            resp = await self.client.put(
                self._url("/openclaw/presets/{id}"), json={"name": "changed"}
            )
            self.assertEqual(resp.status, 404)
            await self._assert_untouched(before)

            # Control: the same routes serve a real id from the store.
            preset = Preset.new("kept", {"text": "kept"}, category="prompt")
            self.assertTrue(store.save_preset(preset))
            resp = await self.client.get(f"/openclaw/presets/{preset.id}")
            self.assertEqual(resp.status, 200)

    @patch("api.rewrite_recipes.require_admin_token", return_value=(True, None))
    @unittest_run_loop
    async def test_rewrite_recipe_routes(self, _admin):
        store = RewriteRecipeStore(storage_dir=self.work.store_dir)
        outside = RewriteRecipe.new(
            name="outside",
            prompt_template="outside",
            operations=[{"path": "/1/inputs/text", "value": "x"}],
        )
        before = self.work.write_victim(outside.to_dict())
        with patch("api.rewrite_recipes.rewrite_recipe_store", store):
            for method in ("get", "delete"):
                resp = await getattr(self.client, method)(
                    self._url("/openclaw/rewrite/recipes/{id}")
                )
                self.assertEqual(resp.status, 404, method)
                await self._assert_untouched(before)
            resp = await self.client.put(
                self._url("/openclaw/rewrite/recipes/{id}"), json={"name": "changed"}
            )
            self.assertEqual(resp.status, 404)
            await self._assert_untouched(before)

            recipe = RewriteRecipe.new(
                name="kept",
                prompt_template="kept",
                operations=[{"path": "/1/inputs/text", "value": "x"}],
            )
            self.assertTrue(store.save_recipe(recipe))
            resp = await self.client.get(f"/openclaw/rewrite/recipes/{recipe.id}")
            self.assertEqual(resp.status, 200)

    @patch("services.parameter_lab.check_rate_limit", return_value=True)
    @patch("services.parameter_lab.require_admin_token", return_value=(True, None))
    @unittest_run_loop
    async def test_parameter_lab_routes(self, _admin, _rate):
        store = ExperimentStore(self.work.root)
        before = self.work.write_victim({"experiment_id": "outside", "k": "outside"})
        with patch("services.parameter_lab.get_store", return_value=store):
            lab_dir = Path(store.store_dir)
            resp = await self.client.get(self._url("/openclaw/lab/experiments/{id}"))
            self.assertEqual(resp.status, 404)
            await self._assert_untouched(before, lab_dir)
            resp = await self.client.post(
                self._url("/openclaw/lab/experiments/{id}/runs/run_1"),
                json={"output": {"x": 1}, "status": "completed"},
            )
            self.assertNotEqual(resp.status, 200)
            await self._assert_untouched(before, lab_dir)


if __name__ == "__main__":
    unittest.main()
