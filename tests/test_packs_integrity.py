import hashlib
import io
import json
import os
import shutil
import tempfile
import unittest
import zipfile
from unittest.mock import ANY, AsyncMock, MagicMock, patch

from api.packs import CleanupFileResponse, PacksHandlers, _is_safe_pack_segment
from services.packs.pack_archive import PackArchive, PackError
from services.packs.pack_manifest import (
    compute_sha256,
    create_manifest,
    validate_manifest_integrity,
)


class MockMultipartReader:
    def __init__(self, field):
        self._field = field
        self._returned = False

    async def next(self):
        if self._returned:
            return None
        self._returned = True
        return self._field


class MockRequest:
    def __init__(self, reader: MockMultipartReader | None = None):
        self.match_info = {}
        self.query = {}
        self._reader = reader or MockMultipartReader(MockField("pack.zip", b""))

    async def multipart(self):
        return self._reader


class MockField:
    def __init__(self, filename, content):
        self.name = "file"
        self.filename = filename
        self.content = content
        self._chunk_gen = self._chunks()

    def _chunks(self):
        yield self.content
        yield b""

    async def read_chunk(self):
        try:
            return next(self._chunk_gen)
        except StopIteration:
            return b""


class TestPacksIntegrity(unittest.TestCase):
    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        self.packs_dir = os.path.join(self.test_dir, "packs")
        os.makedirs(self.packs_dir)

    def tearDown(self):
        shutil.rmtree(self.test_dir)

    def test_zip_traversal_protection(self):
        """Ensure paths with '..' or absolute paths are rejected."""
        # Create a malicious zip in memory
        zip_buffer = io.BytesIO()
        with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("../evil.txt", "attack")

        zip_buffer.seek(0)

        # Write to file
        zip_path = os.path.join(self.test_dir, "malicious.zip")
        with open(zip_path, "wb") as f:
            f.write(zip_buffer.getvalue())

        # Verify extraction raises PackError
        with self.assertRaises(PackError) as cm:
            PackArchive.extract_pack(zip_path, self.packs_dir)
        self.assertIn("Unsafe filename", str(cm.exception))

    def test_zip_bomb_protection(self):
        """Ensure high compression ratio is rejected."""
        # Create a "bomb" (highly compressible)
        zip_buffer = io.BytesIO()
        with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zf:
            # 1MB of zeros compresses to very little
            zf.writestr("bomb.txt", b"0" * (1024 * 1024))

        zip_buffer.seek(0)
        zip_path = os.path.join(self.test_dir, "bomb.zip")
        with open(zip_path, "wb") as f:
            f.write(zip_buffer.getvalue())

        # Mock MAX_COMPRESSION_RATIO just for this test to be strict
        # The default is 100. 1MB of 0s might compress to ~1KB -> ratio 1000.
        try:
            PackArchive.extract_pack(zip_path, self.packs_dir)
            self.fail("Should have raised PackError for zip bomb")
        except PackError as e:
            self.assertIn("Compression ratio too high", str(e))

    def test_deterministic_manifest(self):
        """Ensure create_manifest produces sorted, deterministic output."""
        src_dir = os.path.join(self.test_dir, "src")
        os.makedirs(src_dir)

        # Create files in random order
        with open(os.path.join(src_dir, "b.txt"), "w") as f:
            f.write("b")
        with open(os.path.join(src_dir, "a.txt"), "w") as f:
            f.write("a")

        metadata = {
            "name": "test",
            "version": "1.0.0",
            "type": "template",
            "author": "me",
        }

        manifest_path = create_manifest(src_dir, metadata)

        with open(manifest_path, "r") as f:
            content = json.load(f)

        # Check files are sorted by path
        self.assertEqual(content["files"][0]["path"], "a.txt")
        self.assertEqual(content["files"][1]["path"], "b.txt")

        # Check content is identical if run again
        manifest_path_2 = create_manifest(src_dir, metadata)
        with open(manifest_path, "rb") as f1, open(manifest_path_2, "rb") as f2:
            self.assertEqual(f1.read(), f2.read())


class TestManifestPathConfinement(unittest.TestCase):
    """Manifest file paths come from the uploaded archive and must stay in the pack directory.

    Every target lives in this test's own temporary directories; no link is created.
    """

    OUTSIDE_CONTENT = b"content outside the pack directory"

    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        self.base_dir = os.path.join(self.test_dir, "stage")
        self.outside_dir = os.path.join(self.test_dir, "outside")
        os.makedirs(self.base_dir)
        os.makedirs(self.outside_dir)
        self.outside_file = os.path.join(self.outside_dir, "target.txt")
        with open(self.outside_file, "wb") as handle:
            handle.write(self.OUTSIDE_CONTENT)
        self.outside_hash = hashlib.sha256(self.OUTSIDE_CONTENT).hexdigest()
        with open(os.path.join(self.base_dir, "ok.txt"), "wb") as handle:
            handle.write(b"ok")
        self.ok_hash = hashlib.sha256(b"ok").hexdigest()

    def tearDown(self):
        shutil.rmtree(self.test_dir)

    def _hostile_paths(self):
        # The absolute path of the outside file in forward-slash form is drive-qualified on
        # Windows ("<drive>:/...") and rooted elsewhere; both forms must be refused.
        absolute = os.path.abspath(self.outside_file).replace("\\", "/")
        drive = "C" + ":"
        return [
            absolute,
            drive
            + "/hostile/target.txt",  # fabricated drive-qualified path, never needs to exist
            drive + "target.txt",  # drive-relative
            "ok.txt" + ":stream",  # alternate data stream name
            "//server/share/target.txt",
            "/target.txt",
            "sub\\target.txt",
            "../target.txt",
        ]

    def test_hostile_manifest_paths_are_rejected_before_any_read(self):
        reads = []

        def recording_hash(path):
            reads.append(path)
            return compute_sha256(path)

        for hostile in self._hostile_paths():
            with self.subTest(path=hostile):
                reads.clear()
                manifest = {"files": [{"path": hostile, "sha256": "0" * 64}]}
                with patch(
                    "services.packs.pack_manifest.compute_sha256", recording_hash
                ):
                    errors = validate_manifest_integrity(self.base_dir, manifest)
                text = "\n".join(errors)
                self.assertIn("Invalid path in manifest", text)
                self.assertNotIn(self.outside_hash, text)
                self.assertNotIn("Hash mismatch", text)
                self.assertNotIn("Missing file", text)
                self.assertEqual(reads, [])

    def test_non_string_manifest_paths_are_rejected(self):
        for hostile in (None, 7, ["ok.txt"], {"path": "ok.txt"}):
            with self.subTest(path=hostile):
                manifest = {"files": [{"path": hostile, "sha256": "0" * 64}]}
                errors = validate_manifest_integrity(self.base_dir, manifest)
                self.assertIn("Invalid path in manifest", "\n".join(errors))

    def test_regular_manifest_paths_still_validate(self):
        os.makedirs(os.path.join(self.base_dir, "sub"))
        with open(os.path.join(self.base_dir, "sub", "inner.txt"), "wb") as handle:
            handle.write(b"inner")
        manifest = {
            "files": [
                {"path": "ok.txt", "sha256": self.ok_hash},
                {
                    "path": "sub/inner.txt",
                    "sha256": hashlib.sha256(b"inner").hexdigest(),
                },
            ]
        }
        self.assertEqual(validate_manifest_integrity(self.base_dir, manifest), [])

    def test_import_refuses_an_archive_whose_manifest_points_outside(self):
        pack_json = {
            "name": "confined",
            "version": "1.0.0",
            "type": "template",
            "author": "tester",
            "min_openclaw_version": "0.0.1",
        }
        hostile = self._hostile_paths()[0]
        manifest = {"files": [{"path": hostile, "sha256": "0" * 64}]}
        zip_path = os.path.join(self.test_dir, "hostile_manifest.zip")
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("pack.json", json.dumps(pack_json))
            zf.writestr("manifest.json", json.dumps(manifest))
        target = os.path.join(self.test_dir, "extracted")
        with self.assertRaises(PackError) as caught:
            PackArchive.extract_pack(zip_path, target)
        self.assertIn("Invalid path in manifest", str(caught.exception))
        self.assertNotIn(self.outside_hash, str(caught.exception))


class TestPacksApiAsync(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        self.packs_dir = os.path.join(self.test_dir, "packs")
        os.makedirs(self.packs_dir)

    def tearDown(self):
        shutil.rmtree(self.test_dir)

    @patch("api.packs.web")
    async def test_api_import_flow(self, mock_web):
        """Test import handler flow (mocking aiohttp)."""
        # Setup handlers
        handlers = PacksHandlers(self.packs_dir)

        # Mock auth
        handlers._check_auth = AsyncMock(return_value=True)

        handlers.registry.install_pack = MagicMock(
            return_value={"name": "mypack", "version": "1.0.0"}
        )

        field = MockField("pack.zip", b"dummy_content")
        request = MockRequest(reader=MockMultipartReader(field))

        response = await handlers.import_pack_handler(request)

        self.assertIsNotNone(response)
        mock_web.json_response.assert_called_with(
            {"ok": True, "pack": {"name": "mypack", "version": "1.0.0"}}
        )
        handlers.registry.install_pack.assert_called_once()

    async def test_cleanup_file_response(self):
        """Test CleanupFileResponse deletes file."""
        # Create temp file
        fd, path = tempfile.mkstemp()
        os.close(fd)

        # Write something
        with open(path, "w") as f:
            f.write("dummy")

        resp = CleanupFileResponse(path)

        # Mock the super().prepare to behave like an async no-op (or return None)
        # We can't easily mock the super() call directly on the instance,
        # but we can patch the module-level FileResponse used by CleanupFileResponse
        # NOTE: Patch api.packs.web.* to avoid importing aiohttp in CI.
        with patch(
            "api.packs.web.FileResponse.prepare", new_callable=AsyncMock
        ) as mock_super_prepare:
            # Call prepare
            await resp.prepare(MagicMock())

            # Verify file deleted
            self.assertFalse(os.path.exists(path), "File should be deleted")


class TestPacksApiInputValidation(unittest.IsolatedAsyncioTestCase):
    """Test that API handlers reject path traversal in URL route parameters."""

    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        self.handlers = PacksHandlers(self.test_dir)
        self.handlers._check_auth = AsyncMock(return_value=True)

    def tearDown(self):
        shutil.rmtree(self.test_dir)

    def test_safe_segment_rejects_traversal(self):
        self.assertFalse(_is_safe_pack_segment("../../etc"))
        self.assertFalse(_is_safe_pack_segment(".."))
        self.assertFalse(_is_safe_pack_segment("."))
        self.assertFalse(_is_safe_pack_segment(""))
        self.assertFalse(_is_safe_pack_segment("foo/bar"))
        self.assertFalse(_is_safe_pack_segment("foo\\bar"))

    def test_safe_segment_rejects_aliases_of_other_directories(self):
        for value in ("...", "....", "name.", "1.0.0.", "name\n", "name\r\n", "n a"):
            with self.subTest(value=value):
                self.assertFalse(_is_safe_pack_segment(value))

    def test_safe_segment_accepts_valid(self):
        self.assertTrue(_is_safe_pack_segment("my-pack"))
        self.assertTrue(_is_safe_pack_segment("1.0.0"))
        self.assertTrue(_is_safe_pack_segment("pack_v2.1"))

    @patch("api.packs.web")
    async def test_delete_rejects_traversal_name(self, mock_web):
        mock_web.json_response = MagicMock()
        request = MockRequest()
        request.match_info = {"name": "../../etc", "version": "1.0.0"}
        await self.handlers.delete_pack_handler(request)
        mock_web.json_response.assert_called_with(
            {"ok": False, "error": "Invalid name or version format"}, status=400
        )

    @patch("api.packs.web")
    async def test_delete_rejects_traversal_version(self, mock_web):
        mock_web.json_response = MagicMock()
        request = MockRequest()
        request.match_info = {"name": "my-pack", "version": "../.."}
        await self.handlers.delete_pack_handler(request)
        mock_web.json_response.assert_called_with(
            {"ok": False, "error": "Invalid name or version format"}, status=400
        )

    @patch("api.packs.web")
    async def test_export_rejects_traversal(self, mock_web):
        mock_web.json_response = MagicMock()
        request = MockRequest()
        request.match_info = {"name": "../../etc", "version": "passwd"}
        await self.handlers.export_pack_handler(request)
        mock_web.json_response.assert_called_with(
            {"ok": False, "error": "Invalid name or version format"}, status=400
        )


if __name__ == "__main__":
    unittest.main()
