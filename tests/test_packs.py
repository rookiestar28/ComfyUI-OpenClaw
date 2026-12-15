import json
import os
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path

from services.packs.pack_archive import PackArchive
from services.packs.pack_manifest import (
    MAX_MANIFEST_FILES,
    PackError,
    validate_manifest_integrity,
    validate_pack_metadata,
)
from services.packs.pack_registry import PackRegistry, _validate_pack_segment
from services.packs.pack_types import PackMetadata, PackType
from services.safe_io import PathTraversalError
from tests.directory_link_support import (
    assert_outside_repository,
    make_directory_link,
    remove_directory_link,
)


class TestPackSecurity(unittest.TestCase):
    def setUp(self):
        self.test_dir = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.test_dir)

    def test_metadata_validation(self):
        valid = {
            "name": "test-pack",
            "version": "1.0.0",
            "type": "preset",
            "author": "tester",
            "min_moltbot_version": "0.1.0",
        }
        self.assertEqual(validate_pack_metadata(valid), valid)

        invalid = valid.copy()
        del invalid["name"]
        with self.assertRaisesRegex(PackError, "Missing required field"):
            validate_pack_metadata(invalid)

        invalid_type = valid.copy()
        invalid_type["type"] = "malicious"
        with self.assertRaisesRegex(PackError, "Invalid pack type"):
            validate_pack_metadata(invalid_type)

    def test_integrity_check(self):
        # Create a dummy file
        fpath = os.path.join(self.test_dir, "test.txt")
        with open(fpath, "w") as f:
            f.write("hello")

        # Correct hash for "hello" is 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824
        valid_manifest = {
            "files": [
                {
                    "path": "test.txt",
                    "sha256": "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
                }
            ]
        }
        self.assertEqual(validate_manifest_integrity(self.test_dir, valid_manifest), [])

        # Tampered file
        with open(fpath, "w") as f:
            f.write("hacked")

        errors = validate_manifest_integrity(self.test_dir, valid_manifest)
        self.assertTrue(any("Hash mismatch" in e for e in errors))

    def test_path_traversal_prevention(self):
        zip_path = os.path.join(self.test_dir, "traversal.zip")
        with zipfile.ZipFile(zip_path, "w") as zf:
            zf.writestr("../../../etc/passwd", "root:x:0:0...")

        with self.assertRaisesRegex(PackError, "Unsafe filename"):
            PackArchive.extract_pack(zip_path, os.path.join(self.test_dir, "out"))

    def test_symlink_rejection(self):
        # Python zipfile doesn't make it easy to create symlinks by default without external tools or direct info manipulation.
        # We simulate by mocking ZipInfo or constructing a crafted zip manually if needed.
        # Here we'll try to manually set the external_attr.

        zip_path = os.path.join(self.test_dir, "symlink.zip")
        zinfo = zipfile.ZipInfo("link")
        zinfo.create_system = 3  # Unix
        zinfo.external_attr = 0xA000 << 16 | 0o777  # S_IFLNK

        with zipfile.ZipFile(zip_path, "w") as zf:
            zf.writestr(zinfo, "target")

        with self.assertRaisesRegex(PackError, "Symlinks not allowed"):
            PackArchive.extract_pack(zip_path, os.path.join(self.test_dir, "out"))

    def test_max_files_limit(self):
        # We can mock ZipFile context to avoid creating huge file
        # But honestly, creating 1001 empty entries in memory is fast.
        zip_path = os.path.join(self.test_dir, "huge.zip")
        with zipfile.ZipFile(zip_path, "w") as zf:
            for i in range(MAX_MANIFEST_FILES + 5):
                zf.writestr(f"f{i}.txt", "")

        with self.assertRaisesRegex(PackError, "Too many files"):
            PackArchive.extract_pack(zip_path, os.path.join(self.test_dir, "out"))


class TestPackRegistryPathTraversal(unittest.TestCase):
    """Test that pack_registry rejects path traversal in name/version."""

    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        self.registry = PackRegistry(self.test_dir)

    def tearDown(self):
        shutil.rmtree(self.test_dir)

    def test_validate_segment_rejects_dotdot(self):
        with self.assertRaises(PackError):
            _validate_pack_segment("..", "name")

    def test_validate_segment_rejects_slash(self):
        with self.assertRaises(PackError):
            _validate_pack_segment("../../etc", "name")

    def test_validate_segment_rejects_backslash(self):
        with self.assertRaises(PackError):
            _validate_pack_segment("..\\..\\etc", "name")

    def test_validate_segment_rejects_empty(self):
        with self.assertRaises(PackError):
            _validate_pack_segment("", "version")

    def test_validate_segment_rejects_aliases_of_other_directories(self):
        for value in ("...", "....", "name.", "1.0.0.", "name\n", "name\r\n"):
            with self.subTest(value=value):
                with self.assertRaises(PackError):
                    _validate_pack_segment(value, "name")

    def test_validate_segment_accepts_valid(self):
        _validate_pack_segment("my-pack_v2.1", "name")  # Should not raise

    def test_uninstall_rejects_traversal(self):
        with self.assertRaises(PackError):
            self.registry.uninstall_pack("../../etc", "passwd")

    def test_get_pack_path_rejects_traversal(self):
        with self.assertRaises(PackError):
            self.registry.get_pack_path("../../../tmp", "evil")

    def test_uninstall_rejects_dot_dot_version(self):
        with self.assertRaises(PackError):
            self.registry.uninstall_pack("legit-name", "..")


class TestPackRegistryInstallTraversal(unittest.TestCase):
    """Test that install_pack rejects traversal sequences in zip metadata."""

    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        self.registry = PackRegistry(self.test_dir)

    def tearDown(self):
        shutil.rmtree(self.test_dir)

    def _make_pack_zip(self, name, version):
        """Create a minimal valid pack zip with the given name/version in metadata."""
        import hashlib

        zip_path = os.path.join(self.test_dir, "test.zip")
        pack_meta = {
            "name": name,
            "version": version,
            "type": "preset",
            "author": "tester",
            "min_moltbot_version": "0.1.0",
        }
        pack_json = json.dumps(pack_meta).encode("utf-8")
        pack_hash = hashlib.sha256(pack_json).hexdigest()
        manifest = {"files": [{"path": "pack.json", "sha256": pack_hash}]}

        with zipfile.ZipFile(zip_path, "w") as zf:
            zf.writestr("pack.json", pack_json)
            zf.writestr("manifest.json", json.dumps(manifest))
        return zip_path

    def test_install_rejects_traversal_in_name(self):
        zip_path = self._make_pack_zip("../../etc", "1.0.0")
        with self.assertRaises(PackError):
            self.registry.install_pack(zip_path)

    def test_install_rejects_traversal_in_version(self):
        zip_path = self._make_pack_zip("legit-pack", "../../../tmp")
        with self.assertRaises(PackError):
            self.registry.install_pack(zip_path)

    def test_install_rejects_dotdot_name(self):
        zip_path = self._make_pack_zip("..", "1.0.0")
        with self.assertRaises(PackError):
            self.registry.install_pack(zip_path)

    def test_install_accepts_valid_metadata(self):
        zip_path = self._make_pack_zip("my-pack", "1.0.0")
        meta = self.registry.install_pack(zip_path)
        self.assertEqual(meta["name"], "my-pack")
        self.assertEqual(meta["version"], "1.0.0")


HOSTILE_SEGMENTS = [
    "..",
    ".",
    "...",
    "....",
    "name.",
    "name\n",
    "name\r\n",
    "../name",
    "..\\name",
    "a/b",
    "a\\b",
    "/abs",
    "C:name",
    "C:\\name",
    "name:stream",
    "name::$DATA",
    "\\\\host\\share\\name",
    "\\\\?\\C:\\name",
    "%2e%2e",
    "..%2fname",
    "\uff0e\uff0e\uff0fname",
    "bad\x00name",
    "name ",
    "",
    "n" * 300,
]


def _tree(root):
    found = {}
    for dirpath, dirs, files in os.walk(root):
        for entry in dirs:
            found[os.path.relpath(os.path.join(dirpath, entry), root)] = None
        for entry in files:
            full = os.path.join(dirpath, entry)
            with open(full, "rb") as handle:
                found[os.path.relpath(full, root)] = handle.read()
    return found


class TestPackRegistrySegmentPayloads(unittest.TestCase):
    """Effect-based payload coverage for pack name/version path segments.

    The installed-packs directory sits in the test's own temp directory next to a
    marker tree; whatever a segment does, the marker tree and the sibling of the
    packs directory must stay exactly as they were, and one installed version must
    never be removable by naming another.
    """

    def setUp(self):
        self.base = tempfile.mkdtemp()
        assert_outside_repository(Path(self.base))
        self.state = os.path.join(self.base, "state")
        self.registry = PackRegistry(self.state)
        self.marker_dir = os.path.join(self.base, "marker")
        os.makedirs(self.marker_dir)
        with open(os.path.join(self.marker_dir, "keep.txt"), "w") as handle:
            handle.write("keep")

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def _install(self, name, version):
        helper = TestPackRegistryInstallTraversal("test_install_accepts_valid_metadata")
        helper.test_dir = self.base
        return self.registry.install_pack(helper._make_pack_zip(name, version))

    def test_hostile_segments_never_change_anything_outside_the_packs_dir(self):
        before_outside = _tree(self.marker_dir)
        for raw in HOSTILE_SEGMENTS:
            for name, version in (
                (raw, "1.0.0"),
                ("mypack", raw),
                (raw, raw),
            ):
                with self.subTest(name=name, version=version):
                    # Fresh fixture per case so one failure cannot cascade.
                    shutil.rmtree(self.registry.packs_dir, ignore_errors=True)
                    os.makedirs(self.registry.packs_dir)
                    self._install("mypack", "1.0.0")
                    self._install("mypack", "2.0.0")
                    before_packs = _tree(self.registry.packs_dir)
                    for action in (
                        lambda: self.registry.uninstall_pack(name, version),
                        lambda: self.registry.get_pack_path(name, version),
                        lambda: self._install_overwrite(name, version),
                    ):
                        try:
                            action()
                        except (PackError, ValueError, OSError):
                            pass
                    self.assertEqual(_tree(self.marker_dir), before_outside)
                    # A plain but odd name may legitimately install a new pack; what
                    # must never change is an entry that was already installed.
                    after_packs = _tree(self.registry.packs_dir)
                    for entry, content in before_packs.items():
                        self.assertEqual(after_packs.get(entry, "<missing>"), content)

    def _install_overwrite(self, name, version):
        helper = TestPackRegistryInstallTraversal("test_install_accepts_valid_metadata")
        helper.test_dir = self.base
        zip_path = helper._make_pack_zip(name, version)
        return self.registry.install_pack(zip_path, overwrite=True)

    def test_dot_aliases_do_not_address_another_directory(self):
        """On Windows a trailing dot is dropped by the file system, so ``...`` or
        ``1.0.0.`` would name the pack directory or the version directory itself."""
        self._install("mypack", "1.0.0")
        self._install("mypack", "2.0.0")
        for version in ("...", "1.0.0.", "2.0.0."):
            with self.subTest(version=version):
                with self.assertRaises(PackError):
                    self.registry.uninstall_pack("mypack", version)
                with self.assertRaises(PackError):
                    self.registry.get_pack_path("mypack", version)
        self.assertIsNotNone(self.registry.get_pack_path("mypack", "1.0.0"))
        self.assertIsNotNone(self.registry.get_pack_path("mypack", "2.0.0"))

    def test_linked_pack_directory_is_not_followed(self):
        """Windows: a junction; elsewhere: a symlink. Target made in this temp dir."""
        outside = os.path.join(self.base, "outside_dir")
        os.makedirs(os.path.join(outside, "1.0.0"))
        with open(os.path.join(outside, "1.0.0", "pack.json"), "w") as handle:
            handle.write("{}")
        link = Path(self.registry.packs_dir) / "linked"
        make_directory_link(link, Path(outside))
        try:
            before = _tree(outside)
            with self.assertRaises((PackError, PathTraversalError)):
                self.registry.uninstall_pack("linked", "1.0.0")
            self.assertIsNone(self._get_or_none("linked", "1.0.0"))
            with self.assertRaises((PackError, PathTraversalError)):
                self._install_overwrite("linked", "1.0.0")
            self.assertEqual(_tree(outside), before)
        finally:
            # Link first, asserted gone, then the tree (tearDown).
            if os.path.lexists(link):
                remove_directory_link(link)

    def _get_or_none(self, name, version):
        try:
            return self.registry.get_pack_path(name, version)
        except (PackError, PathTraversalError):
            return None


class TestPackArchiveMemberNamePayloads(unittest.TestCase):
    """Archive member names: whatever the name, nothing may appear outside the
    extraction target, and a refusal is a PackError."""

    NAMES = [
        "../evil.txt",
        "..\\evil.txt",
        "a/../../evil.txt",
        "/abs/evil.txt",
        "C:/evil.txt",
        "C:evil.txt",
        "\\\\host\\share\\evil.txt",
        "\\\\?\\C:\\evil.txt",
        "evil.txt:stream",
        "evil.txt::$DATA",
        "evil.txt.",
        "evil.txt ",
        "\uff0e\uff0e\uff0fevil.txt",
        "bad\x00name.txt",
        "CON",
        "nul.txt",
        "n" * 300,
    ]

    def setUp(self):
        self.base = tempfile.mkdtemp()
        self.zip_dir = tempfile.mkdtemp()
        assert_outside_repository(Path(self.base))
        self.target = os.path.join(self.base, "out")

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)
        shutil.rmtree(self.zip_dir, ignore_errors=True)

    def _zip_with(self, member):
        zip_path = os.path.join(self.zip_dir, "hostile.zip")
        import hashlib

        pack_json = json.dumps(
            {
                "name": "p",
                "version": "1.0.0",
                "type": "preset",
                "author": "t",
                "min_moltbot_version": "0.1.0",
            }
        ).encode("utf-8")
        manifest = {
            "files": [
                {"path": "pack.json", "sha256": hashlib.sha256(pack_json).hexdigest()}
            ]
        }
        with zipfile.ZipFile(zip_path, "w") as zf:
            zf.writestr("pack.json", pack_json)
            zf.writestr("manifest.json", json.dumps(manifest))
            info = zipfile.ZipInfo("placeholder")
            info.filename = member  # bypass the writer's own name clean-up
            zf.writestr(info, b"payload")
        return zip_path

    def test_member_names_never_write_outside_the_target(self):
        for member in self.NAMES:
            with self.subTest(member=member):
                before = {
                    p: _tree(self.base).get(p)
                    for p in _tree(self.base)
                    if not p.startswith("out")
                }
                try:
                    PackArchive.extract_pack(self._zip_with(member), self.target)
                except (PackError, ValueError, OSError, zipfile.BadZipFile):
                    pass
                after = {
                    p: _tree(self.base).get(p)
                    for p in _tree(self.base)
                    if not p.startswith("out")
                }
                self.assertEqual(after, before)
                shutil.rmtree(self.target, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
