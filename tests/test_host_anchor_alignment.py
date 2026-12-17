from __future__ import annotations

import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]

# Surfaces that must describe the *current* host baseline. A prior anchor here is
# a stale claim, not history.
ACTIVE_PUBLIC_PATHS = (
    REPO_ROOT / "README.md",
    REPO_ROOT / "docs" / "release" / "compatibility_matrix.md",
    REPO_ROOT / "docs" / "release" / "support_policy.md",
    REPO_ROOT / "docs" / "frontend_ux_walkthrough.md",
    REPO_ROOT / "docs" / "asset_api_adoption_decision.md",
    REPO_ROOT / "web" / "openclaw_host_surface.js",
)

# R254: dated records of what a past refresh did. They keep their original
# anchors, and rewriting them is itself a failure.
HISTORICAL_RECORD_PATHS = (
    REPO_ROOT / "docs" / "release" / "v1.1.0.md",
    REPO_ROOT / "docs" / "release" / "recent_updates.md",
)
HISTORICAL_REQUIRED_MARKERS = ("3aba3dae", "1.52.1")

STALE_MARKERS = (
    "1377a2f7",
    "ceb5ae1eba",
    "standalone frontend `1.48.1`",
    "9cf91339",
    "v0.29.0-12-g9cf91339",
    "4b3866b838",
    "1.49.1",
    # R254: superseded by the 2026-09-05 source-review baseline.
    "3aba3dae",
    "v0.33.0-27-g3aba3dae",
    "569e65b30f",
    "v1.52.1-3-g569e65b30f",
    "standalone frontend `1.52.1`",
    "`1.49.6`",
    # Superseded by the 2026-11-01 source-review baseline.
    "23559a8f86",
    "v1.55.11-104-g23559a8f86",
)

# Superseded by the 2026-11-24 source-review baseline. They are history, not stale
# claims: the matrix keeps them in `historical_evidence` and the README in its released
# v1.3.2 note, so only the files below, which must describe the current host
# baseline alone, are checked for them.
SUPERSEDED_2026_11_01_MARKERS = (
    "7c4390a6",
    "v0.43.0-21-g7c4390a6f",
    "426f5eea",
    "aa4e48c08d",
    "v1.60.0-209-gaa4e48c08d",
    "5cb2899f",
    "standalone frontend `1.60.0`",
)
# Superseded by the 2026-12-17 source-review baseline. The matrix keeps them in
# `historical_evidence`, the asset decision in its dated history, and the README and
# the release notes in their released v1.3.5 and v1.3.6 entries, so the same
# current-baseline-only files are checked for them.
SUPERSEDED_2026_11_24_MARKERS = (
    "da8bd08e",
    "v0.46.0-46-gda8bd08e4",
    "1.59.11",
    "388973ac",
    "standalone frontend `1.61.8`",
)
CURRENT_BASELINE_ONLY_PATHS = (
    REPO_ROOT / "docs" / "release" / "support_policy.md",
    REPO_ROOT / "docs" / "frontend_ux_walkthrough.md",
    REPO_ROOT / "web" / "openclaw_host_surface.js",
)

CURRENT_MARKERS = (
    # Core tag and reviewed HEAD pin different bundled frontend versions.
    "18f9dcfd",
    "v0.48.0-27-g18f9dcfd2",
    "96489a73",
    "1.61.13",
    "1.61.17",
    # The reviewed standalone frontend head is two commits past its tagged release.
    "848fab1066",
    "d92f9732",
    "v1.62.2",
    "1.62.2",
    # Desktop generations are unchanged and must stay published.
    "85e28b7a",
    "installation_specific",
)

FORBIDDEN_INTERNAL_MARKERS = (
    "." + "planning/",
    "reference/" + "docs/",
    "R" + "234",
)


class TestHostAnchorAlignment(unittest.TestCase):
    def test_active_public_surfaces_remove_stale_host_anchors(self):
        stale_hits: dict[str, list[str]] = {}
        for path in ACTIVE_PUBLIC_PATHS:
            text = path.read_text(encoding="utf-8")
            hits = [marker for marker in STALE_MARKERS if marker in text]
            if hits:
                stale_hits[str(path.relative_to(REPO_ROOT))] = hits
        self.assertEqual(stale_hits, {})

    def test_active_public_surfaces_publish_all_current_anchor_markers(self):
        combined = "\n".join(
            path.read_text(encoding="utf-8") for path in ACTIVE_PUBLIC_PATHS
        )
        missing = [marker for marker in CURRENT_MARKERS if marker not in combined]
        self.assertEqual(missing, [])

    def test_current_baseline_files_do_not_keep_the_superseded_subjects(self):
        hits: dict[str, list[str]] = {}
        for path in CURRENT_BASELINE_ONLY_PATHS:
            text = path.read_text(encoding="utf-8")
            found = [
                m
                for m in SUPERSEDED_2026_11_01_MARKERS + SUPERSEDED_2026_11_24_MARKERS
                if m in text
            ]
            if found:
                hits[str(path.relative_to(REPO_ROOT))] = found
        self.assertEqual(hits, {})

    def test_current_baseline_only_files_are_active_and_not_historical(self):
        self.assertTrue(set(CURRENT_BASELINE_ONLY_PATHS) <= set(ACTIVE_PUBLIC_PATHS))
        self.assertEqual(
            set(CURRENT_BASELINE_ONLY_PATHS) & set(HISTORICAL_RECORD_PATHS), set()
        )

    def test_historical_records_retain_their_original_anchors(self):
        # R254: the allowlist exists so history survives the refresh. Losing a
        # historical anchor means a dated record was rewritten.
        missing: dict[str, list[str]] = {}
        for path in HISTORICAL_RECORD_PATHS:
            text = path.read_text(encoding="utf-8")
            absent = [
                marker for marker in HISTORICAL_REQUIRED_MARKERS if marker not in text
            ]
            if absent:
                missing[str(path.relative_to(REPO_ROOT))] = absent
        self.assertEqual(missing, {})

    def test_historical_allowlist_and_active_surfaces_are_disjoint(self):
        overlap = set(ACTIVE_PUBLIC_PATHS) & set(HISTORICAL_RECORD_PATHS)
        self.assertEqual(overlap, set())

    def test_active_public_surfaces_do_not_expose_internal_planning_material(self):
        leaks: dict[str, list[str]] = {}
        for path in ACTIVE_PUBLIC_PATHS + HISTORICAL_RECORD_PATHS:
            text = path.read_text(encoding="utf-8")
            hits = [marker for marker in FORBIDDEN_INTERNAL_MARKERS if marker in text]
            if hits:
                leaks[str(path.relative_to(REPO_ROOT))] = hits
        self.assertEqual(leaks, {})


if __name__ == "__main__":
    unittest.main()
