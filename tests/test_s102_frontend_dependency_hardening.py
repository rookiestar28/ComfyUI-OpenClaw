import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKAGE_JSON = ROOT / "package.json"
PACKAGE_LOCK = ROOT / "package-lock.json"
WINDOWS_GATE = ROOT / "scripts" / "run_full_tests_windows.ps1"
LINUX_GATE = ROOT / "scripts" / "run_full_tests_linux.sh"
PRE_PUSH_GATE = ROOT / "scripts" / "pre_push_checks.sh"
CI_WORKFLOW = ROOT / ".github" / "workflows" / "ci.yml"
TEST_SOP = ROOT / "tests" / "TEST_SOP.md"
CI_POLICY = ROOT / "docs" / "release" / "ci_regression_policy.md"

PLAYWRIGHT_PACKAGES = ("@playwright/test", "playwright", "playwright-core")
# IMPORTANT: GitHub's `ubuntu-latest` label has meant Ubuntu 26.04 since 2026-11, and
# Playwright releases before 1.61.0 refuse to install Chromium there ("Playwright does
# not support chromium on ubuntu26.04-x64"). Lowering the lock or the manifest floor
# below this value silently breaks the Linux E2E job and the weekly real-host lane.
# Pinning the runner image back to Ubuntu 24.04 is not an accepted substitute: it only
# postpones the same failure until that image is retired.
PLAYWRIGHT_UBUNTU_2604_FLOOR = (1, 61, 0)
# First `ws` release that is not affected by GHSA-37g9-w4hg-h9qr (>= 8.0.0 < 8.23.0).
WS_PATCHED_FLOOR = (8, 23, 0)
# First `vite` release that is not affected by GHSA-p4f5-76q4-ffq7 (>= 8.3.0 < 8.3.7).
VITE_PATCHED_FLOOR = (8, 3, 7)
# First `parse5` release that is not affected by GHSA-wp8c-jm64-5g84 (>= 7.0.0 < 8.1.1).
PARSE5_PATCHED_FLOOR = (8, 1, 1)


def _version_tuple(value: str) -> tuple[int, int, int]:
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", value)
    if match is None:
        raise AssertionError(f"expected a stable semantic version, got {value!r}")
    return tuple(int(part) for part in match.groups())


def _range_floor(spec: str) -> tuple[int, int, int]:
    match = re.fullmatch(r"(?:\^|~|>=)?(\d+\.\d+\.\d+)", spec)
    if match is None:
        raise AssertionError(
            f"expected a caret, tilde, minimum or exact version range, got {spec!r}"
        )
    return _version_tuple(match.group(1))


def _assert_ordered(test: unittest.TestCase, content: str, *needles: str) -> None:
    positions = [content.index(needle) for needle in needles]
    test.assertEqual(
        positions,
        sorted(positions),
        f"expected ordered commands: {' -> '.join(needles)}",
    )


class TestFrontendDependencyHardening(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.package = json.loads(PACKAGE_JSON.read_text(encoding="utf-8"))
        cls.lock = json.loads(PACKAGE_LOCK.read_text(encoding="utf-8"))

    def test_lock_resolves_patched_transitive_dependencies(self):
        packages = self.lock["packages"]
        self.assertGreaterEqual(
            _version_tuple(packages["node_modules/postcss"]["version"]),
            (8, 5, 18),
        )
        self.assertGreaterEqual(
            _version_tuple(packages["node_modules/nanoid"]["version"]),
            (3, 3, 17),
        )

    def test_root_manifest_does_not_claim_transitive_packages(self):
        root_dependencies = {
            name
            for section in ("dependencies", "devDependencies", "optionalDependencies")
            for name in self.package.get(section, {})
        }
        self.assertTrue(
            {"ws", "postcss", "nanoid", "source-map-js", "parse5"}.isdisjoint(
                root_dependencies
            )
        )
        self.assertEqual(self.lock["lockfileVersion"], 3)

    def test_lock_resolves_patched_ws_dependency(self):
        versions = [
            package["version"]
            for path, package in self.lock["packages"].items()
            if path.endswith("node_modules/ws")
        ]
        # IMPORTANT: ws below 8.23.0 answers pings without a bound and can be driven out of
        # memory (high-severity advisory). jsdom 28 and later use undici instead, so the lock
        # may hold no copy at all; that is safe and must not fail here. Keep the floor for
        # every copy that is locked, otherwise a jsdom downgrade or another package can
        # quietly bring the vulnerable range back.
        for version in versions:
            with self.subTest(version=version):
                self.assertGreaterEqual(_version_tuple(version), WS_PATCHED_FLOOR)

    def test_lock_resolves_patched_vite_dependency(self):
        versions = [
            package["version"]
            for path, package in self.lock["packages"].items()
            if path.endswith("node_modules/vite")
        ]
        self.assertTrue(versions, "expected the Vitest bundler dependency")
        # IMPORTANT: vite 8.3.0 - 8.3.6 starts a network-exposed dev server that permits
        # remote code execution (critical advisory). Vite is only a transitive test-toolchain
        # dependency (vitest accepts `^6 || ^7 || ^8`), so the manifest must never name it
        # and the full-tree audit gate is the only other check. Keep this floor on every
        # locked copy, otherwise a lock re-resolution or a nested copy can quietly return to
        # the vulnerable range and every acceptance gate stops at the audit stage again.
        for version in versions:
            with self.subTest(version=version):
                self.assertGreaterEqual(_version_tuple(version), VITE_PATCHED_FLOOR)
        root_dependencies = {
            name
            for section in ("dependencies", "devDependencies", "optionalDependencies")
            for name in self.package.get(section, {})
        }
        self.assertNotIn("vite", root_dependencies)

    def test_lock_resolves_patched_parse5_dependency(self):
        versions = [
            package["version"]
            for path, package in self.lock["packages"].items()
            if path.endswith("node_modules/parse5")
        ]
        self.assertTrue(versions, "expected the jsdom HTML parser dependency")
        # IMPORTANT: parse5 7.0.0 - 8.1.0 throws an uncaught RangeError on two consecutive
        # low surrogates (high-severity advisory). jsdom 29 accepts `^8.0.1`, so the
        # vulnerable 8.0.1 - 8.1.0 releases stay inside its range, and jsdom 26 needs the
        # unpatched 7.x line. Keep this floor on every locked copy, otherwise a lock
        # re-resolution or a jsdom downgrade returns to the vulnerable range and every
        # acceptance gate stops at the audit stage again.
        for version in versions:
            with self.subTest(version=version):
                self.assertGreaterEqual(_version_tuple(version), PARSE5_PATCHED_FLOOR)

    def test_manifest_floor_keeps_jsdom_past_the_inline_style_defects(self):
        # IMPORTANT: jsdom 27 and 28 carry inline-style defects. They drop `!important` on
        # min-width (27) and the whole cssText when it holds `border: 1px solid var(--x)`
        # (27 and 28), which breaks unit tests or silently empties checks of written styles.
        # Lowering this floor to them can leave such checks green without testing anything.
        self.assertGreaterEqual(
            _range_floor(self.package["devDependencies"]["jsdom"]), (29, 1, 1)
        )

    def test_lock_resolves_patched_source_map_dependencies(self):
        versions = [
            package["version"]
            for path, package in self.lock["packages"].items()
            if path.endswith("node_modules/source-map-js")
        ]
        self.assertTrue(versions, "expected the PostCSS source-map dependency")
        # IMPORTANT: pre-1.2.2 indexed source maps can block the event loop;
        # check every locked copy so a nested vulnerable resolution cannot hide.
        for version in versions:
            with self.subTest(version=version):
                self.assertGreaterEqual(_version_tuple(version), (1, 2, 2))

    def test_lock_pins_one_playwright_version_with_ubuntu_2604_support(self):
        packages = self.lock["packages"]
        versions = {
            name: packages[f"node_modules/{name}"]["version"]
            for name in PLAYWRIGHT_PACKAGES
        }
        self.assertEqual(
            len(set(versions.values())),
            1,
            f"the Playwright packages must lock one shared version: {versions}",
        )
        for name, version in versions.items():
            with self.subTest(package=name, version=version):
                self.assertGreaterEqual(
                    _version_tuple(version), PLAYWRIGHT_UBUNTU_2604_FLOOR
                )

    def test_manifest_floor_keeps_playwright_at_ubuntu_2604_support(self):
        spec = self.package["devDependencies"]["@playwright/test"]
        self.assertGreaterEqual(_range_floor(spec), PLAYWRIGHT_UBUNTU_2604_FLOOR)

    def test_windows_full_gate_reconciles_then_audits_frontend_tree(self):
        content = WINDOWS_GATE.read_text(encoding="utf-8")
        self.assertNotIn("$playwrightPkg", content)
        self.assertNotIn("Test-Path $playwrightPkg", content)
        self.assertEqual(content.count('Invoke-Checked "npm ci" { npm ci }'), 1)
        _assert_ordered(
            self,
            content,
            'Invoke-Checked "npm ci" { npm ci }',
            'Invoke-Checked "npm audit" { npm audit --audit-level=high }',
            'Invoke-Checked "frontend E2E" { npm test }',
        )

    def test_linux_full_gate_reconciles_then_audits_frontend_tree(self):
        content = LINUX_GATE.read_text(encoding="utf-8")
        self.assertNotIn("node_modules/@playwright/test/package.json", content)
        self.assertEqual(content.splitlines().count("  npm ci"), 1)
        _assert_ordered(
            self,
            content,
            "npm ci",
            "npm audit --audit-level=high",
            "npm test",
        )

    def test_pre_push_reconciles_then_audits_frontend_tree(self):
        content = PRE_PUSH_GATE.read_text(encoding="utf-8")
        self.assertEqual(content.count("npm ci"), 1)
        _assert_ordered(
            self,
            content,
            "npm ci",
            "npm audit --audit-level=high",
            "npm test",
        )

    def test_ci_security_job_blocks_full_frontend_tree_findings(self):
        content = CI_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("npm ci", content)
        self.assertIn("npm audit --audit-level=high", content)
        self.assertNotIn("npm audit --production", content)
        _assert_ordered(
            self,
            content,
            "npm ci",
            "npm audit --audit-level=high",
        )

    def test_public_acceptance_docs_require_full_frontend_audit(self):
        required_command = "npm audit --audit-level=high"
        self.assertIn(required_command, TEST_SOP.read_text(encoding="utf-8"))
        policy = CI_POLICY.read_text(encoding="utf-8")
        self.assertIn(required_command, policy)
        self.assertIn("development dependencies", policy.lower())


if __name__ == "__main__":
    unittest.main()
